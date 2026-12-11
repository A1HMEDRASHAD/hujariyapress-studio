// =============================================================================
// الشريط السفلي الزجاجي المتكيّف على مستوى النظام — استوديو حجرية برس
// يتبدّل تلقائياً حسب الشاشة (تنقل مغناطيسي + شريط أدوات سياقي + لوحة منبثقة)
// المراسلات السرية مستبعدة منه نهائياً — صفر إيموجي — أيقونات Lucide فقط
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

// عناصر الشريط السفلي الافتراضي (أيقونات متمايزة بوضوح — المراسلات السرية مستبعدة)
const DOCK_ITEMS = Object.freeze([
  { id: 'dashboard', label: 'غرفة الأخبار', icon: 'home' },
  { id: 'posts', label: 'المنشورات والمراجعة', icon: 'newspaper' },
  { id: 'notebook', label: 'كتابة خبر جديد', icon: 'plus', isCenter: true },
  { id: 'designer', label: 'مونتاج الصور', icon: 'image' },
  { id: 'more', label: 'المزيد', icon: 'layout-grid', isMore: true },
]);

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

// =============================================================================
// الحالة المشتركة للشريط السياقي المتكيّف (على مستوى النظام بالكامل)
// =============================================================================

let activeAdaptiveConfig = null;
let dockController = null;

/**
 * تفعيل الشريط السفلي المتكيّف بأدوات الشاشة الحالية.
 */
export function setAdaptiveDock(config) {
  if (!config || typeof config !== 'object') {
    clearAdaptiveDock();
    return;
  }

  activeAdaptiveConfig = {
    id: String(config.id || 'adaptive'),
    layout: config.layout === 'actions' ? 'actions' : 'scroll',
    crimsonTint: Boolean(config.crimsonTint),
    edgeToEdge: Boolean(config.edgeToEdge),
    collapsed: Boolean(config.collapsed),
    revealLabel: String(config.revealLabel || 'أدوات الصفحة'),
    revealIcon: String(config.revealIcon || 'sliders-horizontal'),
    pinnedStart: Array.isArray(config.pinnedStart) ? config.pinnedStart : [],
    items: Array.isArray(config.items) ? config.items : [],
    pinnedEnd: Array.isArray(config.pinnedEnd) ? config.pinnedEnd : [],
    popoverHtml: typeof config.popoverHtml === 'string' ? config.popoverHtml : '',
    onPopoverMount: typeof config.onPopoverMount === 'function' ? config.onPopoverMount : null,
    onAction: typeof config.onAction === 'function' ? config.onAction : null,
    onReveal: typeof config.onReveal === 'function' ? config.onReveal : null,
  };

  if (dockController) {
    dockController.renderAdaptive({ preserveScroll: true });
  }
}

/**
 * تحديث جزئي للشريط السياقي النشط دون فقدان موضع التمرير الأفقي للأدوات.
 */
export function updateAdaptiveDock(patch = {}) {
  if (!activeAdaptiveConfig || !patch || typeof patch !== 'object') return;
  activeAdaptiveConfig = {
    ...activeAdaptiveConfig,
    ...patch,
  };
  if (dockController) {
    dockController.renderAdaptive({ preserveScroll: true });
  }
}

/**
 * طيّ الشريط السياقي أو إظهاره أثناء الكتابة الحرة.
 */
export function setAdaptiveDockCollapsed(collapsed, options = {}) {
  if (!activeAdaptiveConfig) return;
  activeAdaptiveConfig = {
    ...activeAdaptiveConfig,
    collapsed: Boolean(collapsed),
    ...(options.revealLabel ? { revealLabel: String(options.revealLabel) } : {}),
    ...(options.revealIcon ? { revealIcon: String(options.revealIcon) } : {}),
    ...(collapsed ? { popoverHtml: '', onPopoverMount: null } : {}),
  };
  if (dockController) {
    dockController.renderAdaptive({ preserveScroll: true });
  }
}

/**
 * فتح أو إغلاق الدرج الفرعي المنبثق فوق الشريط المتكيّف (مثل قائمة Aa والأحجام).
 */
export function setAdaptiveDockPopover(html = '', onMount = null) {
  if (!activeAdaptiveConfig) return;
  activeAdaptiveConfig = {
    ...activeAdaptiveConfig,
    collapsed: html ? false : activeAdaptiveConfig.collapsed,
    popoverHtml: typeof html === 'string' ? html : '',
    onPopoverMount: typeof onMount === 'function' ? onMount : null,
  };
  if (dockController) {
    dockController.renderPopoverOnly();
  }
}

/**
 * إعادة الشريط السفلي إلى وضع التنقل الرئيسي الافتراضي.
 */
export function clearAdaptiveDock(expectedId = null) {
  if (expectedId && activeAdaptiveConfig && activeAdaptiveConfig.id !== expectedId) {
    return;
  }
  activeAdaptiveConfig = null;
  if (dockController) {
    dockController.renderDefault(false);
  }
}

export function isAdaptiveDockActive() {
  return Boolean(activeAdaptiveConfig);
}

// =============================================================================
// أدوات مساعدة لبناء الأزرار والهيكل
// =============================================================================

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

function formatDockBadge(count) {
  const num = Number(count) || 0;
  if (num <= 0) return '';
  const text = num > 99 ? '99+' : String(num);
  return `<span class="hp-dock-badge" aria-label="${escapeAttr(text)}">${escapeHtml(text)}</span>`;
}

function resolveActiveDockId(currentRoute, moreOpen) {
  if (moreOpen) return 'more';
  if (MORE_BUCKET_ROUTES.has(currentRoute)) return 'more';
  const direct = DOCK_ITEMS.find((item) => item.id === currentRoute);
  return direct ? direct.id : 'dashboard';
}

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

function buildDefaultDockHtml(state, moreOpen) {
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

function renderAdaptiveItemHtml(item) {
  if (!item || typeof item !== 'object') return '';
  if (item.type === 'separator') {
    return '<span class="hp-dock-ctx-sep" aria-hidden="true"></span>';
  }

  const classes = ['hp-dock-ctx-btn'];
  if (item.variant === 'primary') classes.push('is-primary');
  else if (item.variant === 'soft') classes.push('is-soft');
  else if (item.variant === 'ghost') classes.push('is-ghost');

  const hasText = Boolean(item.label || item.textBadge);
  if (item.iconOnly || (!hasText && item.icon)) {
    classes.push('is-icon-only');
  }
  if (item.grow) classes.push('is-grow');
  if (item.active) classes.push('is-active');

  const ariaLabel = item.ariaLabel || item.title || item.label || item.textBadge || item.id || '';
  const iconPart = item.icon ? iconHtml(item.icon, 'hp-icon hp-icon-sm') : '';
  const badgePart = item.textBadge
    ? `<span class="hp-dock-ctx-text-badge">${escapeHtml(item.textBadge)}</span>`
    : '';
  const labelPart = item.label ? `<span>${escapeHtml(item.label)}</span>` : '';

  return `
    <button
      type="button"
      class="${classes.join(' ')}"
      data-ctx-action="${escapeAttr(item.id || '')}"
      ${item.preserveFocus ? 'data-preserve-focus="true"' : ''}
      aria-label="${escapeAttr(ariaLabel)}"
      title="${escapeAttr(item.title || ariaLabel)}"
      aria-pressed="${item.active ? 'true' : 'false'}"
      ${item.disabled ? 'disabled' : ''}
    >
      ${iconPart}${badgePart}${labelPart}
    </button>
  `;
}

function buildAdaptiveDockHtml(cfg) {
  if (cfg.collapsed) {
    return `
      <div class="hp-dock-wrap ${cfg.edgeToEdge ? 'is-edge-to-edge' : ''}">
        <div data-dock-popover-slot hidden></div>
        <button
          type="button"
          class="hp-dock-reveal-pill"
          data-ctx-reveal="true"
          aria-label="${escapeAttr(cfg.revealLabel)}"
        >
          ${iconHtml(cfg.revealIcon, 'hp-icon hp-icon-sm')}
          <span>${escapeHtml(cfg.revealLabel)}</span>
        </button>
      </div>
    `;
  }

  const startHtml = cfg.pinnedStart.map(renderAdaptiveItemHtml).join('');
  const itemsHtml = cfg.items.map(renderAdaptiveItemHtml).join('');
  const endHtml = cfg.pinnedEnd.map(renderAdaptiveItemHtml).join('');

  const bodyHtml =
    cfg.layout === 'actions'
      ? `
          <div class="hp-dock-ctx-actions">
            ${startHtml ? `<div class="hp-dock-ctx-pin">${startHtml}</div>` : ''}
            ${itemsHtml}
            ${endHtml ? `<div class="hp-dock-ctx-pin">${endHtml}</div>` : ''}
          </div>
        `
      : `
          ${startHtml ? `<div class="hp-dock-ctx-pin">${startHtml}</div>` : ''}
          <div class="hp-dock-ctx-scroll" data-dock-ctx-scroll>${itemsHtml}</div>
          ${endHtml ? `<div class="hp-dock-ctx-pin">${endHtml}</div>` : ''}
        `;

  return `
    <div class="hp-dock-wrap ${cfg.edgeToEdge ? 'is-edge-to-edge' : ''}">
      <div data-dock-popover-slot ${cfg.popoverHtml ? '' : 'hidden'}></div>
      <div
        class="hp-dock is-adaptive ${cfg.crimsonTint ? 'is-crimson-tint' : ''}"
        role="toolbar"
        aria-label="أدوات الشاشة الحالية"
      >
        ${bodyHtml}
      </div>
    </div>
  `;
}

function findAdaptiveItemById(cfg, actionId) {
  if (!cfg || !actionId) return null;
  const buckets = [cfg.pinnedStart, cfg.items, cfg.pinnedEnd];
  for (const list of buckets) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item && item.id === actionId) return item;
    }
  }
  return null;
}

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

// =============================================================================
// تركيب الشريط السفلي المتكيّف وإرجاع دالة تنظيف شاملة
// =============================================================================

export function renderStudioDock(dockHost) {
  if (!dockHost) return () => {};

  let moreSheetEl = null;
  let moreOpen = false;
  let magnetFrameId = 0;
  let popoverCleanup = null;

  const cleanupPopover = () => {
    if (typeof popoverCleanup === 'function') {
      try {
        popoverCleanup();
      } catch {
        // تجاهل
      }
      popoverCleanup = null;
    }
  };

  const mountPopoverContent = () => {
    cleanupPopover();
    const slot = dockHost.querySelector('[data-dock-popover-slot]');
    if (!slot) return;

    if (!activeAdaptiveConfig || !activeAdaptiveConfig.popoverHtml || activeAdaptiveConfig.collapsed) {
      slot.hidden = true;
      slot.innerHTML = '';
      return;
    }

    slot.hidden = false;
    slot.innerHTML = `<div class="hp-dock-popover">${activeAdaptiveConfig.popoverHtml}</div>`;
    renderIcons(slot);

    const popoverEl = slot.firstElementChild;
    if (popoverEl && typeof activeAdaptiveConfig.onPopoverMount === 'function') {
      const cleanup = activeAdaptiveConfig.onPopoverMount(popoverEl);
      if (typeof cleanup === 'function') {
        popoverCleanup = cleanup;
      }
    }
  };

  const positionMagnet = (instant = false) => {
    if (activeAdaptiveConfig) return;
    if (magnetFrameId) window.cancelAnimationFrame(magnetFrameId);

    magnetFrameId = window.requestAnimationFrame(() => {
      magnetFrameId = 0;
      const nav = dockHost.querySelector('.hp-dock:not(.is-adaptive)');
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
        void magnet.offsetWidth;
        magnet.style.transition = '';
      }
    });
  };

  const closeMoreSheet = ({ repaintDock = true } = {}) => {
    if (!moreOpen && !moreSheetEl) return;
    moreOpen = false;

    if (moreSheetEl && moreSheetEl.parentNode) {
      moreSheetEl.parentNode.removeChild(moreSheetEl);
    }
    moreSheetEl = null;

    const hasModal = Boolean(document.querySelector('#modal-root .hp-modal-backdrop'));
    const hasCal = Boolean(document.querySelector('.hp-cal-backdrop'));
    const diagRoot = document.getElementById('diag-root');
    const hasDiag = Boolean(diagRoot && !diagRoot.hidden);
    if (!hasModal && !hasCal && !hasDiag) {
      document.body.classList.remove('hp-scroll-locked');
    }

    if (repaintDock) {
      paint(getState(), false);
    }
  };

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

  const renderAdaptive = ({ preserveScroll = true } = {}) => {
    if (!activeAdaptiveConfig) {
      paintDefault(getState(), false);
      return;
    }

    if (moreOpen) {
      closeMoreSheet({ repaintDock: false });
    }

    const prevScrollEl = dockHost.querySelector('[data-dock-ctx-scroll]');
    const savedScrollLeft = preserveScroll && prevScrollEl ? prevScrollEl.scrollLeft : 0;

    cleanupPopover();
    dockHost.innerHTML = buildAdaptiveDockHtml(activeAdaptiveConfig);
    renderIcons(dockHost);
    mountPopoverContent();

    if (preserveScroll) {
      const nextScrollEl = dockHost.querySelector('[data-dock-ctx-scroll]');
      if (nextScrollEl) {
        nextScrollEl.scrollLeft = savedScrollLeft;
      }
    }
  };

  const paintDefault = (currentState = getState(), instantMagnet = false) => {
    cleanupPopover();
    dockHost.innerHTML = buildDefaultDockHtml(currentState, moreOpen);
    renderIcons(dockHost);
    positionMagnet(instantMagnet);
  };

  const paint = (currentState = getState(), instantMagnet = false) => {
    if (activeAdaptiveConfig) {
      renderAdaptive({ preserveScroll: true });
      return;
    }
    paintDefault(currentState, instantMagnet);
  };

  dockController = {
    renderAdaptive,
    renderPopoverOnly: mountPopoverContent,
    renderDefault: (instant = false) => paintDefault(getState(), instant),
  };

  paint(getState(), true);

  // ---------------------------------------------------------------------------
  // منع فقدان تحديد النص عند النقر على أزرار التنسيق في الوضع السياقي
  // ---------------------------------------------------------------------------
  const onMouseDown = (event) => {
    const btn =
      event.target instanceof Element
        ? event.target.closest('[data-preserve-focus="true"]')
        : null;
    if (btn) {
      event.preventDefault();
    }
  };

  // ---------------------------------------------------------------------------
  // التفاعل المغناطيسي للشريط الافتراضي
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
    if (activeAdaptiveConfig || event.pointerType === 'touch') return;
    const item =
      event.target instanceof Element ? event.target.closest('.hp-dock-item') : null;
    if (!item) return;
    applyItemMagnet(item, event.clientX, event.clientY);
  };

  const onPointerDown = (event) => {
    if (activeAdaptiveConfig) return;
    const item =
      event.target instanceof Element ? event.target.closest('.hp-dock-item') : null;
    if (!item) return;
    applyItemMagnet(item, event.clientX, event.clientY);
  };

  const onPointerRelease = (event) => {
    if (activeAdaptiveConfig) return;
    const item =
      event.target instanceof Element ? event.target.closest('.hp-dock-item') : null;
    if (item) {
      resetItemMagnet(item);
      return;
    }
    dockHost.querySelectorAll('.hp-dock-item').forEach(resetItemMagnet);
  };

  const onClick = async (event) => {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl) return;

    // 1) زر استعادة الشريط السياقي بعد طيّه
    const revealBtn = targetEl.closest('[data-ctx-reveal="true"]');
    if (revealBtn instanceof HTMLButtonElement && activeAdaptiveConfig) {
      activeAdaptiveConfig = {
        ...activeAdaptiveConfig,
        collapsed: false,
      };
      renderAdaptive({ preserveScroll: true });
      if (typeof activeAdaptiveConfig.onReveal === 'function') {
        activeAdaptiveConfig.onReveal();
      }
      return;
    }

    // 2) أزرار الشريط السياقي المتكيّف
    const ctxBtn = targetEl.closest('[data-ctx-action]');
    if (ctxBtn instanceof HTMLButtonElement && activeAdaptiveConfig) {
      if (ctxBtn.disabled) return;
      const actionId = ctxBtn.getAttribute('data-ctx-action') || '';
      const matchedItem = findAdaptiveItemById(activeAdaptiveConfig, actionId);

      try {
        if (typeof navigator.vibrate === 'function') navigator.vibrate(6);
      } catch {
        // تجاهل
      }

      if (matchedItem && typeof matchedItem.onClick === 'function') {
        matchedItem.onClick(actionId, ctxBtn, event);
        return;
      }
      if (typeof activeAdaptiveConfig.onAction === 'function') {
        activeAdaptiveConfig.onAction(actionId, ctxBtn, event);
      }
      return;
    }

    // 3) أزرار الشريط الافتراضي للتنقل الرئيسي
    const btn = targetEl.closest('[data-dock-id]');
    if (!(btn instanceof HTMLButtonElement)) return;

    const dockId = btn.getAttribute('data-dock-id');

    try {
      if (typeof navigator.vibrate === 'function') navigator.vibrate(8);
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
    if (!activeAdaptiveConfig) {
      positionMagnet(true);
    }
  };

  const onKeydown = (event) => {
    if (event.key !== 'Escape') return;
    if (moreOpen) {
      event.preventDefault();
      closeMoreSheet();
      return;
    }
    if (activeAdaptiveConfig && activeAdaptiveConfig.popoverHtml) {
      event.preventDefault();
      setAdaptiveDockPopover('');
    }
  };

  // إعادة الشريط تلقائياً للوضع الافتراضي عند تبديل المسار بين الشاشات
  const onRouteWillChange = () => {
    if (activeAdaptiveConfig) {
      activeAdaptiveConfig = null;
      paintDefault(getState(), false);
    }
  };

  dockHost.addEventListener('mousedown', onMouseDown);
  dockHost.addEventListener('pointermove', onPointerMove, { passive: true });
  dockHost.addEventListener('pointerdown', onPointerDown, { passive: true });
  dockHost.addEventListener('pointerup', onPointerRelease, { passive: true });
  dockHost.addEventListener('pointercancel', onPointerRelease, { passive: true });
  dockHost.addEventListener('pointerout', onPointerRelease, { passive: true });
  dockHost.addEventListener('click', onClick);
  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('hp:route-will-change', onRouteWillChange);
  document.addEventListener('keydown', onKeydown);

  const unsubscribe = subscribeState((nextState) => {
    if (moreOpen) {
      closeMoreSheet({ repaintDock: false });
    }
    if (!activeAdaptiveConfig) {
      paintDefault(nextState, false);
    }
  }, selectDockRenderKey);

  return () => {
    if (magnetFrameId) window.cancelAnimationFrame(magnetFrameId);
    cleanupPopover();
    closeMoreSheet({ repaintDock: false });
    if (dockController) dockController = null;
    dockHost.removeEventListener('mousedown', onMouseDown);
    dockHost.removeEventListener('pointermove', onPointerMove);
    dockHost.removeEventListener('pointerdown', onPointerDown);
    dockHost.removeEventListener('pointerup', onPointerRelease);
    dockHost.removeEventListener('pointercancel', onPointerRelease);
    dockHost.removeEventListener('pointerout', onPointerRelease);
    dockHost.removeEventListener('click', onClick);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('hp:route-will-change', onRouteWillChange);
    document.removeEventListener('keydown', onKeydown);
    unsubscribe();
  };
}

export default renderStudioDock;

// === END OF js/shell/dock.js ===
