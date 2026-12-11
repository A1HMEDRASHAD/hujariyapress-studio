// =============================================================================
// الشريط السفلي الزجاجي القرمزي المغناطيسي وقائمة «المزيد» — استوديو حجرية برس
// المرحلة 1 — تنقل أيقوني نظيف، حركة مغناطيسية على GPU، والمراسلات السرية مستبعدة منه
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import { ROLE_META, STUDIO_ROUTES } from '../config/constants.js';
import { logoutStudio } from '../core/auth.js';
import { openDiagnostics } from '../core/diagnostics.js';
import { canAccessRoute, navigateTo } from '../core/router.js';
import {
  getEffectiveRole,
  getState,
  hasPermission,
  isAdmin,
  isDeveloper,
  subscribeState,
} from '../core/state.js';
import {
  confirmModal,
  escapeAttr,
  escapeHtml,
  iconHtml,
  renderIcons,
} from '../core/ui.js';

// عناصر الشريط السفلي الخمسة (المراسلات السرية مستبعدة نهائياً من الشريط السفلي)
const DOCK_ITEMS = Object.freeze([
  { id: 'dashboard', label: 'غرفة الأخبار', icon: 'layout-dashboard' },
  { id: 'posts', label: 'المنشورات والمراجعة', icon: 'newspaper' },
  { id: 'notebook', label: 'الدفتر المركّز', icon: 'plus', isCenter: true },
  { id: 'designer', label: 'مونتاج الصور', icon: 'image' },
  { id: 'more', label: 'المزيد', icon: 'layout-grid', isMore: true },
]);

// المسارات التي تندرج تحت زر «المزيد» لتلوين التبويب عند زيارتها
const MORE_BUCKET_ROUTES = new Set([
  'dossiers',
  'live',
  'staff',
  'alerts',
  'developer',
  'analytics',
  'notes',
  'support',
  'profile',
]);

/**
 * استخلاص حرفين تعبيريين للعضو عند غياب الصورة الشخصية.
 */
function buildInitials(name = '', email = '') {
  const cleanName = String(name || '').trim();
  if (cleanName) {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return cleanName.slice(0, 2).toUpperCase();
  }
  const cleanEmail = String(email || '').trim();
  return cleanEmail ? cleanEmail.slice(0, 2).toUpperCase() : 'ح';
}

/**
 * تنسيق شارة عدّاد صغيرة على أيقونات الشريط.
 */
function formatDockBadge(count) {
  const num = Number(count) || 0;
  if (num <= 0) return '';
  const text = num > 99 ? '99+' : String(num);
  return `<span class="hp-dock-badge" aria-label="${escapeAttr(text)}">${escapeHtml(text)}</span>`;
}

/**
 * تحديد زر الشريط النشط حالياً وفق المسار المفتوح وحالة قائمة «المزيد».
 */
function resolveActiveDockId(currentRoute, moreOpen) {
  if (moreOpen) return 'more';
  if (MORE_BUCKET_ROUTES.has(currentRoute)) return 'more';
  const direct = DOCK_ITEMS.find((item) => item.id === currentRoute);
  return direct ? direct.id : 'dashboard';
}

/**
 * بناء مجموعات قائمة «المزيد» الزجاجية محكومة بصلاحيات العضو
 * (دون المراسلات السرية المحصورة بالبانر العلوي).
 */
function buildMoreGroups(state) {
  const canManageStaff =
    isAdmin(state) || hasPermission('canDelegatePermissions', state);

  const editorialItems = [
    { id: 'dossiers', label: STUDIO_ROUTES.dossiers.title, icon: STUDIO_ROUTES.dossiers.icon },
    { id: 'live', label: STUDIO_ROUTES.live.title, icon: STUDIO_ROUTES.live.icon },
    { id: 'notes', label: STUDIO_ROUTES.notes.title, icon: STUDIO_ROUTES.notes.icon },
  ].filter((item) => canAccessRoute(item.id, state));

  const governanceItems = [
    ...(canManageStaff
      ? [{ id: 'staff', label: STUDIO_ROUTES.staff.title, icon: STUDIO_ROUTES.staff.icon }]
      : []),
    ...(canAccessRoute('analytics', state)
      ? [{ id: 'analytics', label: STUDIO_ROUTES.analytics.title, icon: STUDIO_ROUTES.analytics.icon }]
      : []),
    { id: 'alerts', label: STUDIO_ROUTES.alerts.title, icon: STUDIO_ROUTES.alerts.icon },
    ...(isDeveloper(state)
      ? [{ id: 'developer', label: STUDIO_ROUTES.developer.title, icon: STUDIO_ROUTES.developer.icon }]
      : []),
  ].filter((item) => canAccessRoute(item.id, state));

  const accountItems = [
    { id: 'profile', label: STUDIO_ROUTES.profile.title, icon: STUDIO_ROUTES.profile.icon },
    { id: 'support', label: STUDIO_ROUTES.support.title, icon: STUDIO_ROUTES.support.icon },
  ].filter((item) => canAccessRoute(item.id, state));

  return [
    { title: 'التحرير والميدان', items: editorialItems },
    { title: 'الإدارة والحوكمة', items: governanceItems },
    { title: 'الحساب والمساندة', items: accountItems },
  ].filter((group) => group.items.length > 0);
}

/**
 * بناء HTML الشريط السفلي الزجاجي القرمزي.
 */
function buildDockHtml(state, moreOpen) {
  const currentRoute = state.ui?.currentRoute || 'dashboard';
  const activeDockId = resolveActiveDockId(currentRoute, moreOpen);
  const canSeePending = isAdmin(state) || hasPermission('canReview', state);
  const pendingReview = canSeePending ? Number(state.ui?.pendingReviewCount) || 0 : 0;
  const activeLive = Number(state.ui?.activeLiveCount) || 0;

  const buttonsHtml = DOCK_ITEMS.map((item) => {
    const isActive = activeDockId === item.id;
    const isCenter = item.isCenter === true;

    let badgeHtml = '';
    if (item.id === 'posts' && pendingReview > 0) {
      badgeHtml = formatDockBadge(pendingReview);
    } else if (item.id === 'more' && activeLive > 0) {
      badgeHtml = formatDockBadge(activeLive);
    }

    return `
      <button
        type="button"
        class="hp-dock-item ${isCenter ? 'hp-dock-item-center' : ''} ${isActive ? 'is-active' : ''}"
        data-dock-id="${escapeAttr(item.id)}"
        aria-label="${escapeAttr(item.label)}"
        aria-current="${isActive && !item.isMore ? 'page' : 'false'}"
        ${item.isMore ? `aria-expanded="${moreOpen ? 'true' : 'false'}"` : ''}
      >
        ${iconHtml(item.icon, 'hp-icon')}
        ${isCenter ? '' : '<span class="hp-dock-dot" aria-hidden="true"></span>'}
        ${badgeHtml}
        <span class="hp-dock-tooltip" aria-hidden="true">${escapeHtml(item.label)}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="hp-dock-wrap">
      <nav class="hp-dock" aria-label="التنقل الرئيسي للاستوديو">
        <span class="hp-dock-magnet" data-dock-magnet aria-hidden="true"></span>
        ${buttonsHtml}
      </nav>
    </div>
  `;
}

/**
 * بصمة الحالة التي تستدعي تحديث الشريط السفلي فقط عند تغيّرها.
 */
function selectDockRenderKey(state) {
  const s = state.auth?.staff || {};
  return [
    state.ui?.currentRoute || '',
    state.ui?.previewAsJournalist ? '1' : '0',
    state.ui?.pendingReviewCount || 0,
    state.ui?.activeLiveCount || 0,
    s.role || '',
    s.permissions?.canReview ? '1' : '0',
    s.permissions?.canViewAnalytics ? '1' : '0',
    s.permissions?.canDelegatePermissions ? '1' : '0',
  ].join('|');
}

/**
 * تركيب الشريط السفلي المغناطيسي وإرجاع دالة تنظيف شاملة.
 */
export function renderStudioDock(dockHost) {
  if (!dockHost) return () => {};

  let moreSheetEl = null;
  let moreOpen = false;
  let magnetFrameId = 0;

  /**
   * تحريك الكبسولة الزجاجية المغناطيسية بدقة خلف التبويب النشط.
   */
  const positionMagnet = (instant = false) => {
    if (magnetFrameId) window.cancelAnimationFrame(magnetFrameId);

    magnetFrameId = window.requestAnimationFrame(() => {
      magnetFrameId = 0;
      const nav = dockHost.querySelector('.hp-dock');
      const magnet = dockHost.querySelector('[data-dock-magnet]');
      if (!nav || !magnet) return;

      const activeBtn = nav.querySelector('.hp-dock-item.is-active');
      if (!activeBtn || activeBtn.classList.contains('hp-dock-item-center')) {
        magnet.classList.remove('is-visible');
        return;
      }

      const navRect = nav.getBoundingClientRect();
      const btnRect = activeBtn.getBoundingClientRect();
      if (!navRect.width || !btnRect.width) return;

      const horizontalInset = 4;
      const targetWidth = Math.max(44, Math.round(btnRect.width - horizontalInset * 2));
      const targetLeft = Math.round(btnRect.left - navRect.left + horizontalInset);

      if (instant) {
        magnet.style.transition = 'none';
      }

      magnet.style.width = `${targetWidth}px`;
      magnet.style.transform = `translate3d(${targetLeft}px, 0, 0) scale(1)`;
      magnet.classList.add('is-visible');

      if (instant) {
        // إجبار إعادة حساب الإطار قبل إعادة تفعيل الانتقال السلس
        void magnet.offsetWidth;
        magnet.style.transition = '';
      }
    });
  };

  /**
   * إغلاق قائمة «المزيد» الزجاجية بأمان دون فك قفل التمرير إذا كانت هناك نافذة أخرى مفتوحة.
   */
  const closeMoreSheet = ({ repaintDock = true } = {}) => {
    if (!moreOpen && !moreSheetEl) return;
    moreOpen = false;

    if (moreSheetEl && moreSheetEl.parentNode) {
      moreSheetEl.parentNode.removeChild(moreSheetEl);
    }
    moreSheetEl = null;

    const hasModal = Boolean(document.querySelector('#modal-root .hp-modal-backdrop'));
    const diagRoot = document.getElementById('diag-root');
    const hasDiag = Boolean(diagRoot && !diagRoot.hidden);
    if (!hasModal && !hasDiag) {
      document.body.classList.remove('hp-scroll-locked');
    }

    if (repaintDock) {
      paint(getState(), false);
    }
  };

  /**
   * فتح قائمة «المزيد» الزجاجية المنزلقة.
   */
  const openMoreSheet = () => {
    if (moreOpen) {
      closeMoreSheet();
      return;
    }

    const state = getState();
    const staff = state.auth?.staff || {};
    const user = state.auth?.user || {};
    const currentRoute = state.ui?.currentRoute || 'dashboard';
    const effectiveRole = getEffectiveRole(state);
    const roleInfo = ROLE_META[effectiveRole] || ROLE_META.correspondent;
    const displayName = staff.displayName || user.displayName || 'عضو الكادر';
    const photoUrl = staff.photoUrl || user.photoURL || '';
    const initials = buildInitials(displayName, staff.email || user.email);
    const groups = buildMoreGroups(state);

    moreOpen = true;
    paint(state, false);

    const backdrop = document.createElement('div');
    backdrop.className = 'hp-more-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', 'قائمة المزيد في استوديو حجرية برس');

    const groupsHtml = groups
      .map(
        (group) => `
          <div>
            <div class="hp-more-group-title">${escapeHtml(group.title)}</div>
            <div class="hp-more-grid">
              ${group.items
                .map((item) => {
                  const isCurrent = currentRoute === item.id;
                  return `
                    <button
                      type="button"
                      class="hp-more-tile ${isCurrent ? 'is-active' : ''}"
                      data-more-route="${escapeAttr(item.id)}"
                    >
                      <span class="hp-more-tile-icon">
                        ${iconHtml(item.icon, 'hp-icon')}
                      </span>
                      <span class="hp-more-tile-label">${escapeHtml(item.label)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
      )
      .join('');

    backdrop.innerHTML = `
      <div class="hp-more-sheet">
        <div class="hp-more-handle-bar" aria-hidden="true">
          <span class="hp-more-handle"></span>
        </div>

        <div class="hp-more-header">
          <div class="hp-more-user">
            <span class="hp-header-avatar-btn" style="pointer-events:none;">
              ${
                photoUrl
                  ? `<img src="${escapeAttr(photoUrl)}" alt="" referrerpolicy="no-referrer">`
                  : `<span>${escapeHtml(initials)}</span>`
              }
            </span>
            <div style="min-width:0;">
              <div class="hp-more-user-name">${escapeHtml(displayName)}</div>
              <div class="hp-more-user-role">
                <span>${escapeHtml(roleInfo.label)}</span>
                ${
                  staff.staffCode
                    ? `<span aria-hidden="true">•</span><span dir="ltr" style="font-family:var(--hp-font-mono);font-size:0.72rem;">${escapeHtml(
                        staff.staffCode
                      )}</span>`
                    : ''
                }
              </div>
            </div>
          </div>

          <button
            type="button"
            class="hp-btn hp-btn-ghost hp-btn-icon hp-btn-sm"
            data-more-action="close"
            aria-label="إغلاق القائمة"
          >
            ${iconHtml('x', 'hp-icon hp-icon-sm')}
          </button>
        </div>

        <div class="hp-more-body">
          ${groupsHtml}

          <div class="hp-more-footer-actions">
            <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-more-action="diag">
              ${iconHtml('stethoscope', 'hp-icon hp-icon-sm')}
              <span>الفاحص الجراحي</span>
            </button>
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-more-action="logout">
              ${iconHtml('log-out', 'hp-icon hp-icon-sm')}
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>
      </div>
    `;

    backdrop.addEventListener('click', async (event) => {
      if (event.target === backdrop) {
        closeMoreSheet();
        return;
      }

      const routeBtn =
        event.target instanceof Element ? event.target.closest('[data-more-route]') : null;
      if (routeBtn instanceof HTMLButtonElement) {
        const targetRoute = routeBtn.getAttribute('data-more-route');
        closeMoreSheet({ repaintDock: false });
        if (targetRoute) {
          await navigateTo(targetRoute);
        }
        return;
      }

      const actionBtn =
        event.target instanceof Element ? event.target.closest('[data-more-action]') : null;
      if (actionBtn instanceof HTMLButtonElement) {
        const action = actionBtn.getAttribute('data-more-action');
        if (action === 'close') {
          closeMoreSheet();
        } else if (action === 'diag') {
          closeMoreSheet();
          openDiagnostics();
        } else if (action === 'logout') {
          closeMoreSheet();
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
      }
    });

    document.body.appendChild(backdrop);
    document.body.classList.add('hp-scroll-locked');
    renderIcons(backdrop);
    moreSheetEl = backdrop;
  };

  /**
   * إعادة رسم الشريط وتحديث موقع الكبسولة المغناطيسية.
   */
  const paint = (currentState = getState(), instantMagnet = false) => {
    dockHost.innerHTML = buildDockHtml(currentState, moreOpen);
    renderIcons(dockHost);
    positionMagnet(instantMagnet);
  };

  paint(getState(), true);

  // ---------------------------------------------------------------------------
  // التفاعل المغناطيسي للأزرار (جذب لطيف نحو نقطة اللمس/المؤشر وعودة مرنة)
  // ---------------------------------------------------------------------------
  const resetItemMagnet = (item) => {
    if (!(item instanceof HTMLElement)) return;
    item.style.setProperty('--mag-x', '0px');
    item.style.setProperty('--mag-y', '0px');
  };

  const applyItemMagnet = (item, clientX, clientY) => {
    if (!(item instanceof HTMLElement)) return;
    const rect = item.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const relX = (clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const relY = (clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    const pullX = Math.max(-4.5, Math.min(4.5, relX * 4.5));
    const pullY = Math.max(-3.5, Math.min(3.5, relY * 3.5));

    item.style.setProperty('--mag-x', `${pullX.toFixed(2)}px`);
    item.style.setProperty('--mag-y', `${pullY.toFixed(2)}px`);
  };

  const onPointerMove = (event) => {
    if (event.pointerType === 'touch') return;
    const item =
      event.target instanceof Element ? event.target.closest('.hp-dock-item') : null;
    if (!item) return;
    applyItemMagnet(item, event.clientX, event.clientY);
  };

  const onPointerDown = (event) => {
    const item =
      event.target instanceof Element ? event.target.closest('.hp-dock-item') : null;
    if (!item) return;
    applyItemMagnet(item, event.clientX, event.clientY);
  };

  const onPointerRelease = (event) => {
    const item =
      event.target instanceof Element ? event.target.closest('.hp-dock-item') : null;
    if (item) {
      resetItemMagnet(item);
      return;
    }
    dockHost.querySelectorAll('.hp-dock-item').forEach(resetItemMagnet);
  };

  const onClick = async (event) => {
    const btn =
      event.target instanceof Element ? event.target.closest('[data-dock-id]') : null;
    if (!(btn instanceof HTMLButtonElement)) return;

    const dockId = btn.getAttribute('data-dock-id');

    // اهتزاز لمسي خفيف جداً على الهواتف الداعمة
    try {
      if (typeof navigator.vibrate === 'function') {
        navigator.vibrate(8);
      }
    } catch {
      // تجاهل
    }

    if (dockId === 'more') {
      openMoreSheet();
      return;
    }

    if (moreOpen) {
      closeMoreSheet({ repaintDock: false });
    }

    if (dockId) {
      await navigateTo(dockId);
    }
  };

  const onResize = () => {
    positionMagnet(true);
  };

  const onKeydown = (event) => {
    if (moreOpen && event.key === 'Escape') {
      event.preventDefault();
      closeMoreSheet();
    }
  };

  dockHost.addEventListener('pointermove', onPointerMove, { passive: true });
  dockHost.addEventListener('pointerdown', onPointerDown, { passive: true });
  dockHost.addEventListener('pointerup', onPointerRelease, { passive: true });
  dockHost.addEventListener('pointercancel', onPointerRelease, { passive: true });
  dockHost.addEventListener('pointerout', onPointerRelease, { passive: true });
  dockHost.addEventListener('click', onClick);
  window.addEventListener('resize', onResize, { passive: true });
  document.addEventListener('keydown', onKeydown);

  const unsubscribe = subscribeState((nextState) => {
    if (moreOpen) {
      closeMoreSheet({ repaintDock: false });
    }
    paint(nextState, false);
  }, selectDockRenderKey);

  return () => {
    if (magnetFrameId) window.cancelAnimationFrame(magnetFrameId);
    closeMoreSheet({ repaintDock: false });
    dockHost.removeEventListener('pointermove', onPointerMove);
    dockHost.removeEventListener('pointerdown', onPointerDown);
    dockHost.removeEventListener('pointerup', onPointerRelease);
    dockHost.removeEventListener('pointercancel', onPointerRelease);
    dockHost.removeEventListener('pointerout', onPointerRelease);
    dockHost.removeEventListener('click', onClick);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKeydown);
    unsubscribe();
  };
}

export default renderStudioDock;

// === END OF js/shell/dock.js ===
