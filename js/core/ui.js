// =============================================================================
// طبقة واجهة المستخدم الأساسية — استوديو حجرية برس (Hujariya Press)
// النوافذ الزجاجية، الإشعارات العائمة، حارس الروابط الخارجية، وأيقونات Lucide
// صفر إيموجي في كافة المكونات والتنبيهات
// =============================================================================

import { BRIDGE_CONFIG, ORG_INFO } from '../config/constants.js';

const activeModals = [];
let externalLinkGuardInstalled = false;
let pendingIconRenderTimer = null;

// =============================================================================
// 1. تنقية النصوص والسمات لحماية الواجهة من XSS
// =============================================================================

/**
 * ترميز النص الآمن للعرض داخل HTML.
 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * ترميز القيم النصية داخل سمات HTML.
 */
export function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

// =============================================================================
// 2. محرك أيقونات Lucide الهندسية (صفر إيموجي)
// =============================================================================

/**
 * توليد وسم HTML لأيقونة Lucide هندسية.
 */
export function iconHtml(name, className = 'hp-icon') {
  const safeName = String(name || 'circle').replace(/[^a-z0-9-]/gi, '');
  const safeClass = escapeAttr(className || 'hp-icon');
  return `<i data-lucide="${safeName}" class="${safeClass}" aria-hidden="true"></i>`;
}

/**
 * تفعيل أيقونات Lucide داخل عنصر محدد أو كامل المستند مع إعادة محاولة آمنة
 * إذا كانت مكتبة Lucide ما زالت قيد التحميل المؤجّل (defer).
 */
export function renderIcons(root = document) {
  const target = root && typeof root.querySelectorAll === 'function' ? root : document;

  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    try {
      const nodes = target.querySelectorAll ? target.querySelectorAll('[data-lucide]') : [];
      if (nodes.length === 0) return true;

      window.lucide.createIcons({
        attrs: { 'stroke-width': 2 },
        nameAttr: 'data-lucide',
        root: target === document ? undefined : target,
      });
      return true;
    } catch {
      try {
        window.lucide.createIcons();
        return true;
      } catch {
        return false;
      }
    }
  }

  // إعادة محاولة مؤجّلة مرة واحدة إذا لم تجهز مكتبة Lucide بعد
  if (!pendingIconRenderTimer) {
    pendingIconRenderTimer = window.setTimeout(() => {
      pendingIconRenderTimer = null;
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        try {
          window.lucide.createIcons();
        } catch {
          // تجاهل
        }
      }
    }, 350);
  }

  return false;
}

// =============================================================================
// 3. الإشعارات العائمة (Toasts)
// =============================================================================

const TOAST_ICON_BY_TYPE = Object.freeze({
  info: 'info',
  success: 'check-circle-2',
  warning: 'alert-triangle',
  error: 'x-circle',
});

/**
 * عرض تنبيه عائم زجاجي في أعلى الشاشة.
 */
export function showToast(
  message,
  { type = 'info', duration = 4200, dismissible = true } = {}
) {
  const root = document.getElementById('toast-root');
  if (!root || !message) return () => {};

  const safeType = TOAST_ICON_BY_TYPE[type] ? type : 'info';
  const iconName = TOAST_ICON_BY_TYPE[safeType];

  // الإبقاء على آخر 4 إشعارات فقط منعاً لازدحام شاشة الجوال
  while (root.children.length >= 4) {
    root.removeChild(root.firstElementChild);
  }

  const toastEl = document.createElement('div');
  toastEl.className = `hp-toast hp-toast-${safeType}`;
  toastEl.setAttribute('role', safeType === 'error' ? 'alert' : 'status');
  toastEl.innerHTML = `
    ${iconHtml(iconName, 'hp-icon')}
    <span class="hp-toast-msg">${escapeHtml(message)}</span>
    ${
      dismissible
        ? `<button type="button" class="hp-btn hp-btn-icon hp-btn-sm" data-toast-close aria-label="إغلاق التنبيه" style="background:transparent;border:0;width:30px;height:30px;min-width:30px;min-height:30px;">${iconHtml('x', 'hp-icon hp-icon-sm')}</button>`
        : ''
    }
  `;

  let closed = false;
  let timerId = null;

  const dismiss = () => {
    if (closed) return;
    closed = true;
    if (timerId) window.clearTimeout(timerId);
    toastEl.style.opacity = '0';
    toastEl.style.transform = 'translateY(-6px)';
    toastEl.style.transition = 'opacity 160ms ease, transform 160ms ease';
    window.setTimeout(() => {
      if (toastEl.parentNode) toastEl.parentNode.removeChild(toastEl);
    }, 170);
  };

  const closeBtn = toastEl.querySelector('[data-toast-close]');
  if (closeBtn) {
    closeBtn.addEventListener('click', dismiss);
  }

  root.appendChild(toastEl);
  renderIcons(toastEl);

  if (duration > 0) {
    timerId = window.setTimeout(dismiss, duration);
  }

  return dismiss;
}

// =============================================================================
// 4. النوافذ الزجاجية الحوارية (Modals) مع قفل التمرير الآمن
// =============================================================================

function syncModalScrollLock() {
  if (activeModals.length > 0) {
    document.body.classList.add('hp-scroll-locked');
  } else {
    document.body.classList.remove('hp-scroll-locked');
  }
}

/**
 * فتح نافذة زجاجية حوارية مرنة وإرجاع مقبض تحكم بالإغلاق.
 */
export function openModal({
  title = '',
  icon = '',
  bodyHtml = '',
  footerHtml = '',
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = true,
  maxWidth = 480,
  onClose = null,
} = {}) {
  const root = document.getElementById('modal-root');
  if (!root) {
    return { close: () => {}, element: null };
  }

  const backdrop = document.createElement('div');
  backdrop.className = 'hp-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');

  backdrop.innerHTML = `
    <div class="hp-modal-card glass-surface-strong" style="max-width:${Number(maxWidth) || 480}px">
      ${
        title || showCloseButton
          ? `
            <div class="hp-modal-header">
              <h2 class="hp-modal-title">
                ${icon ? iconHtml(icon, 'hp-icon') : ''}
                <span>${escapeHtml(title)}</span>
              </h2>
              ${
                showCloseButton
                  ? `<button type="button" class="hp-btn hp-btn-ghost hp-btn-icon hp-btn-sm" data-modal-close aria-label="إغلاق النافذة">${iconHtml('x', 'hp-icon hp-icon-sm')}</button>`
                  : ''
              }
            </div>
          `
          : ''
      }
      <div class="hp-modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="hp-modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;

  let closed = false;
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const close = (reason = 'manual') => {
    if (closed) return;
    closed = true;

    const idx = activeModals.indexOf(entry);
    if (idx >= 0) activeModals.splice(idx, 1);

    document.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    syncModalScrollLock();

    if (previousFocus && document.contains(previousFocus)) {
      try {
        previousFocus.focus({ preventScroll: true });
      } catch {
        // تجاهل
      }
    }

    if (typeof onClose === 'function') {
      try {
        onClose(reason);
      } catch {
        // تجاهل
      }
    }
  };

  const onKeyDown = (event) => {
    if (!closeOnEscape || event.key !== 'Escape') return;
    // أغلق النافذة العليا فقط في حال تداخل نافذتين
    if (activeModals[activeModals.length - 1] !== entry) return;
    event.preventDefault();
    close('escape');
  };

  const entry = { close, element: backdrop };
  activeModals.push(entry);

  if (closeOnBackdrop) {
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) {
        close('backdrop');
      }
    });
  }

  const closeBtn = backdrop.querySelector('[data-modal-close]');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => close('button'));
  }

  document.addEventListener('keydown', onKeyDown);
  root.appendChild(backdrop);
  syncModalScrollLock();
  renderIcons(backdrop);

  return entry;
}

/**
 * إغلاق كافة النوافذ الزجاجية المفتوحة فوراً.
 */
export function closeAllModals() {
  while (activeModals.length > 0) {
    const top = activeModals[activeModals.length - 1];
    top.close('close_all');
  }
}

/**
 * نافذة تأكيد زجاجية موحّدة (تدعم التأكيد المشدّد بكتابة نص مطابق مثل بريد العضو).
 */
export function confirmModal({
  title = 'تأكيد الإجراء',
  message = '',
  html = '',
  icon = 'shield-alert',
  confirmText = 'تأكيد',
  cancelText = 'إلغاء',
  tone = 'primary', // primary | danger | warning
  requireInput = '', // نص يجب كتابته بدقة لتفعيل زر التأكيد
  requireInputLabel = '',
  requireInputPlaceholder = '',
  closeOnBackdrop = true,
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(Boolean(result));
    };

    const btnClass =
      tone === 'danger'
        ? 'hp-btn-danger'
        : tone === 'warning'
        ? 'hp-btn-primary'
        : 'hp-btn-primary';

    const hasGuardInput = typeof requireInput === 'string' && requireInput.trim().length > 0;
    const expectedValue = hasGuardInput ? requireInput.trim() : '';

    const bodyHtml = `
      ${message ? `<p style="margin-bottom:${html || hasGuardInput ? '14px' : '0'}">${escapeHtml(message)}</p>` : ''}
      ${html || ''}
      ${
        hasGuardInput
          ? `
            <div style="margin-top:14px;display:flex;flex-direction:column;gap:8px;">
              <label for="hp-confirm-guard-input" style="font-size:0.84rem;font-weight:700;color:var(--hp-ink);">
                ${escapeHtml(requireInputLabel || `اكتب النص التالي للتأكيد: ${expectedValue}`)}
              </label>
              <input
                id="hp-confirm-guard-input"
                type="text"
                dir="auto"
                autocomplete="off"
                spellcheck="false"
                placeholder="${escapeAttr(requireInputPlaceholder || expectedValue)}"
                style="width:100%;min-height:44px;padding:10px 12px;border-radius:12px;border:1px solid var(--hp-glass-border-strong);background:#fff;"
              >
            </div>
          `
          : ''
      }
    `;

    const footerHtml = `
      <button type="button" class="hp-btn hp-btn-ghost" data-confirm-cancel>${escapeHtml(cancelText)}</button>
      <button type="button" class="hp-btn ${btnClass}" data-confirm-ok ${hasGuardInput ? 'disabled' : ''}>${escapeHtml(confirmText)}</button>
    `;

    const modal = openModal({
      title,
      icon,
      bodyHtml,
      footerHtml,
      closeOnBackdrop,
      onClose: () => finish(false),
    });

    const cancelBtn = modal.element?.querySelector('[data-confirm-cancel]');
    const okBtn = modal.element?.querySelector('[data-confirm-ok]');
    const guardInput = modal.element?.querySelector('#hp-confirm-guard-input');

    if (guardInput && okBtn) {
      guardInput.addEventListener('input', () => {
        const matched = guardInput.value.trim().toLowerCase() === expectedValue.toLowerCase();
        okBtn.disabled = !matched;
      });
      window.setTimeout(() => guardInput.focus(), 50);
    }

    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        finish(false);
        modal.close('cancel');
      });
    }

    if (okBtn) {
      okBtn.addEventListener('click', () => {
        if (hasGuardInput && guardInput) {
          if (guardInput.value.trim().toLowerCase() !== expectedValue.toLowerCase()) {
            return;
          }
        }
        finish(true);
        modal.close('confirm');
      });
    }
  });
}

/**
 * نافذة التأكيد الزجاجية الخاصة بسياسة السرية الافتراضية لاسم الكاتب.
 */
export function confirmAuthorNameReveal(displayName, contextLabel = 'هذا المنشور') {
  const safeName = displayName || 'اسمك الشخصي';
  return confirmModal({
    title: 'تأكيد إظهار الاسم الشخصي للجمهور',
    icon: 'eye',
    tone: 'warning',
    message: `الوضع الافتراضي في حجرية برس هو النشر باسم المؤسسة «${ORG_INFO.defaultAuthorName}» حفاظاً على سرية الصحفي. هل تؤكد رغبتك في إظهار اسمك الشخصي (${safeName}) على ${contextLabel}؟`,
    confirmText: 'نعم، أظهر اسمي الشخصي',
    cancelText: 'الإبقاء باسم حجرية برس',
  });
}

/**
 * نافذة إدخال نصي زجاجية (تُستخدم لأسباب الاعتذار عن الدعوات وملاحظات غرفة المراجعة).
 */
export function promptModal({
  title = 'إدخال ملاحظة',
  message = '',
  label = 'التفاصيل',
  placeholder = '',
  initialValue = '',
  required = false,
  multiline = true,
  confirmText = 'حفظ',
  cancelText = 'إلغاء',
  icon = 'edit-3',
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const fieldHtml = multiline
      ? `<textarea id="hp-prompt-field" rows="4" placeholder="${escapeAttr(placeholder)}" style="width:100%;padding:12px;border-radius:14px;border:1px solid var(--hp-glass-border-strong);background:#fff;resize:vertical;">${escapeHtml(initialValue)}</textarea>`
      : `<input id="hp-prompt-field" type="text" value="${escapeAttr(initialValue)}" placeholder="${escapeAttr(placeholder)}" style="width:100%;min-height:44px;padding:10px 12px;border-radius:12px;border:1px solid var(--hp-glass-border-strong);background:#fff;">`;

    const bodyHtml = `
      ${message ? `<p style="margin-bottom:12px;">${escapeHtml(message)}</p>` : ''}
      <div style="display:flex;flex-direction:column;gap:8px;">
        <label for="hp-prompt-field" style="font-size:0.84rem;font-weight:700;color:var(--hp-ink);">${escapeHtml(label)}</label>
        ${fieldHtml}
      </div>
    `;

    const footerHtml = `
      <button type="button" class="hp-btn hp-btn-ghost" data-prompt-cancel>${escapeHtml(cancelText)}</button>
      <button type="button" class="hp-btn hp-btn-primary" data-prompt-ok ${required && !String(initialValue).trim() ? 'disabled' : ''}>${escapeHtml(confirmText)}</button>
    `;

    const modal = openModal({
      title,
      icon,
      bodyHtml,
      footerHtml,
      onClose: () => finish(null),
    });

    const field = modal.element?.querySelector('#hp-prompt-field');
    const okBtn = modal.element?.querySelector('[data-prompt-ok]');
    const cancelBtn = modal.element?.querySelector('[data-prompt-cancel]');

    if (field && okBtn && required) {
      field.addEventListener('input', () => {
        okBtn.disabled = field.value.trim().length === 0;
      });
    }

    if (field) {
      window.setTimeout(() => field.focus(), 50);
    }

    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        finish(null);
        modal.close('cancel');
      });
    }

    if (okBtn) {
      okBtn.addEventListener('click', () => {
        const val = field ? field.value.trim() : '';
        if (required && !val) return;
        finish(val);
        modal.close('confirm');
      });
    }
  });
}

// =============================================================================
// 5. حارس الروابط الخارجية (External Link Guard)
// =============================================================================

/**
 * التحقق مما إذا كان الرابط ينتمي إلى نطاقات المنظومة الموثوقة.
 */
export function isTrustedUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return true;
  const trimmed = rawUrl.trim();
  if (
    trimmed.startsWith('#') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:')
  ) {
    return true;
  }

  let parsed;
  try {
    parsed = new URL(trimmed, window.location.href);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const trustedOrigins = new Set([window.location.origin]);
  for (const candidate of [ORG_INFO.publicOrigin, BRIDGE_CONFIG.baseUrl, BRIDGE_CONFIG.r2PublicUrl]) {
    try {
      if (candidate) trustedOrigins.add(new URL(candidate).origin);
    } catch {
      // تجاهل
    }
  }

  if (trustedOrigins.has(parsed.origin)) return true;
  if (parsed.hostname === 'rawi-ye.com' || parsed.hostname.endsWith('.rawi-ye.com')) {
    return true;
  }

  return false;
}

/**
 * تفعيل حارس الروابط الخارجية على مستوى الاستوديو لمنع مغادرة غير مقصودة أو روابط خطرة.
 */
export function installExternalLinkGuard() {
  if (externalLinkGuardInstalled) return;
  externalLinkGuardInstalled = true;

  document.addEventListener('click', async (event) => {
    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!anchor) return;
    if (anchor.hasAttribute('data-bypass-link-guard')) return;

    const href = anchor.getAttribute('href') || '';
    if (!href || isTrustedUrl(href)) return;

    event.preventDefault();

    let displayHost = href;
    try {
      displayHost = new URL(href, window.location.href).hostname;
    } catch {
      // إبقاء النص كما هو
    }

    const approved = await confirmModal({
      title: 'مغادرة الاستوديو إلى رابط خارجي',
      icon: 'external-link',
      tone: 'warning',
      message: `أنت على وشك فتح رابط خارجي على النطاق (${displayHost}). تأكد من موثوقية المصدر قبل المتابعة.`,
      html: `<div class="hp-code-box" style="margin-bottom:0;">${escapeHtml(href)}</div>`,
      confirmText: 'فتح في تبويب جديد',
      cancelText: 'البقاء في الاستوديو',
    });

    if (approved) {
      window.open(href, '_blank', 'noopener,noreferrer');
    }
  });
}

// =============================================================================
// 6. النسخ السريع وتنسيق التواريخ والأحجام والأدوات المساندة
// =============================================================================

/**
 * نسخ نص إلى الحافظة مع بديل متوافق مع متصفحات الجوال.
 */
export async function copyToClipboard(text, successMessage = 'تم النسخ إلى الحافظة.') {
  const value = String(text ?? '');
  if (!value) return false;

  let copied = false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      copied = true;
    } catch {
      copied = false;
    }
  }

  if (!copied) {
    try {
      const temp = document.createElement('textarea');
      temp.value = value;
      temp.setAttribute('readonly', '');
      temp.style.position = 'fixed';
      temp.style.top = '-9999px';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.focus();
      temp.select();
      copied = document.execCommand('copy');
      document.body.removeChild(temp);
    } catch {
      copied = false;
    }
  }

  if (copied && successMessage) {
    showToast(successMessage, { type: 'success', duration: 2600 });
  } else if (!copied) {
    showToast('تعذّر النسخ تلقائياً؛ يرجى تحديد النص ونسخه يدوياً.', { type: 'warning' });
  }

  return copied;
}

/**
 * تحويل أي قيمة زمنية (Firestore Timestamp / Date / ISO / ms) إلى كائن Date صالح.
 */
export function normalizeToDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'object' && typeof value.toDate === 'function') {
    const d = value.toDate();
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'object' && typeof value.seconds === 'number') {
    const d = new Date(value.seconds * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * تنسيق التاريخ والوقت بالصيغة العربية الواضحة.
 */
export function formatArabicDateTime(value, { withTime = true } = {}) {
  const date = normalizeToDate(value);
  if (!date) return 'غير محدد';

  try {
    const options = withTime
      ? {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }
      : {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        };
    return new Intl.DateTimeFormat('ar-YE-u-nu-latn', options).format(date);
  } catch {
    return date.toLocaleString('ar');
  }
}

/**
 * تنسيق الوقت النسبي بالعربية (منذ لحظات / منذ 5 دقائق / ...).
 */
export function formatRelativeTimeAr(value) {
  const date = normalizeToDate(value);
  if (!date) return '';

  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSeconds < 45) return 'الآن';
  if (diffSeconds < 3600) {
    const mins = Math.floor(diffSeconds / 60);
    return mins === 1 ? 'منذ دقيقة' : mins === 2 ? 'منذ دقيقتين' : `منذ ${mins} دقائق`;
  }
  if (diffSeconds < 86400) {
    const hours = Math.floor(diffSeconds / 3600);
    return hours === 1 ? 'منذ ساعة' : hours === 2 ? 'منذ ساعتين' : `منذ ${hours} ساعات`;
  }
  const days = Math.floor(diffSeconds / 86400);
  if (days < 7) {
    return days === 1 ? 'منذ يوم' : days === 2 ? 'منذ يومين' : `منذ ${days} أيام`;
  }
  return formatArabicDateTime(date, { withTime: false });
}

/**
 * تنسيق حجم الملفات بالعربية.
 */
export function formatBytesAr(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '0 بايت';
  if (num < 1024) return `${num} بايت`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} ك.ب`;
  return `${(num / (1024 * 1024)).toFixed(2)} م.ب`;
}

/**
 * ربط فتح الفاحص الجراحي عبر 5 نقرات متتالية على الشعار (خلال 3 ثوانٍ).
 */
export function bindLogoDiagnosticsTap(element, onTrigger) {
  if (!element || typeof onTrigger !== 'function') return () => {};

  let tapCount = 0;
  let resetTimer = null;

  const handler = () => {
    tapCount += 1;
    if (resetTimer) window.clearTimeout(resetTimer);

    if (tapCount >= 5) {
      tapCount = 0;
      onTrigger();
      return;
    }

    resetTimer = window.setTimeout(() => {
      tapCount = 0;
    }, 3000);
  };

  element.addEventListener('click', handler);
  return () => {
    element.removeEventListener('click', handler);
    if (resetTimer) window.clearTimeout(resetTimer);
  };
}

/**
 * تفعيل حالة الانشغال (Spinner + تعطيل) على زر أثناء تنفيذ عملية غير متزامنة.
 */
export function setButtonBusy(button, isBusy, busyLabel = 'جارٍ التنفيذ...') {
  if (!(button instanceof HTMLButtonElement)) return;

  if (isBusy) {
    if (!button.dataset.origHtml) {
      button.dataset.origHtml = button.innerHTML;
    }
    button.disabled = true;
    button.innerHTML = `<span class="hp-spinner" aria-hidden="true"></span><span>${escapeHtml(busyLabel)}</span>`;
  } else {
    button.disabled = false;
    if (button.dataset.origHtml) {
      button.innerHTML = button.dataset.origHtml;
      delete button.dataset.origHtml;
      renderIcons(button);
    }
  }
}

// === END OF js/core/ui.js ===
