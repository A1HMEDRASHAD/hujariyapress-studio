// =============================================================================
// الشريط السفلي الزجاجي العصري المتكيّف على مستوى النظام — استوديو حجرية برس
// هوية زجاجية نهارية انسيابية (Liquid Glass Squircle) — أيقونات صافية بدون نصوص
// تنقل نظيف مباشر (بلا زر «المزيد») + ظهور «المراسلات» وعدّادها اللحظي للمخوّلين فقط
// توافق كامل مع الدفتر الأبيض والشاشات الفرعية (طيّ، لوحة منبثقة، preserveFocus، scroll)
// صفر إيموجي — أيقونات Lucide فقط
// =============================================================================

import { STUDIO_ROUTES } from '../config/constants.js';
import { canAccessRoute, navigateTo } from '../core/router.js';
import {
  getState,
  hasPermission,
  isActiveStaff,
  isAdmin,
  isDeveloper,
  subscribeState,
} from '../core/state.js';
import { escapeAttr, escapeHtml, iconHtml, renderIcons } from '../core/ui.js';
import {
  canUseSecretChat,
  subscribeSecretChatRooms,
} from '../services/comms-service.js';

// =============================================================================
// 1. الحالة المشتركة للشريط السياقي المتكيّف على مستوى النظام بالكامل
// =============================================================================

let activeAdaptiveConfig = null;
let dockController = null;

function ensureModernDockStylesheet() {
  if (document.getElementById('hp-dock-modern-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-dock-modern-css';
  link.rel = 'stylesheet';
  link.href = './css/dock-modern.css';
  document.head.appendChild(link);
}

function resolveRouteId(candidates, fallback) {
  for (const id of candidates) {
    if (STUDIO_ROUTES && STUDIO_ROUTES[id]) return id;
  }
  return fallback;
}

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
    items: Array.isArray(config.items)
      ? config.items
      : Array.isArray(config.buttons)
      ? config.buttons
      : [],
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
 * يدعم الصيغتين: updateAdaptiveDock(patch) أو updateAdaptiveDock(id, patch).
 */
export function updateAdaptiveDock(patchOrId = {}, maybePatch = null) {
  if (!activeAdaptiveConfig) return;

  let patch = null;
  if (typeof patchOrId === 'string') {
    if (patchOrId && activeAdaptiveConfig.id !== patchOrId) return;
    patch = maybePatch && typeof maybePatch === 'object' ? maybePatch : null;
  } else if (patchOrId && typeof patchOrId === 'object') {
    patch = patchOrId;
  }

  if (!patch) return;

  activeAdaptiveConfig = {
    ...activeAdaptiveConfig,
    ...patch,
  };

  if (dockController) {
    dockController.renderAdaptive({ preserveScroll: true });
  }
}

/**
 * طيّ الشريط السياقي أو إظهاره أثناء الكتابة الحرة في الدفتر الأبيض.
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

/**
 * إخفاء أو إظهار الشريط السفلي العائم بسلاسة (مثل وضع ملء الشاشة داخل غرف المحادثة).
 */
export function setDockHidden(hidden) {
  if (hidden) {
    document.body.dataset.dockHidden = 'on';
  } else {
    delete document.body.dataset.dockHidden;
  }
}

// =============================================================================
// 2. بناء عناصر التنقل الرئيسية النظيفة (أيقونات صافية + فلترة بالصلاحيات)
// =============================================================================

function buildPrimaryDockItems(state) {
  const canSeePending =
    isDeveloper(state) || isAdmin(state) || hasPermission('canReview', state);
  const pendingReview = canSeePending ? Math.max(0, Number(state.ui?.pendingReviewCount) || 0) : 0;
  const activeLive = Math.max(0, Number(state.ui?.activeLiveCount) || 0);
  const unreadChat = Math.max(0, Number(state.ui?.unreadChatCount) || 0);

  const chatRouteId = resolveRouteId(['chat', 'secret_chat', 'secret-chat', 'messages'], 'chat');
  const liveRouteId = resolveRouteId(['live', 'live_coverages'], 'live');
  const canOpenDesigner = canAccessRoute('designer', state);
  const canOpenChat = canUseSecretChat(state);

  const items = [
    {
      id: 'dashboard',
      label: 'الرئيسية',
      icon: 'home',
      badge: 0,
      liveDot: false,
    },
    {
      id: 'posts',
      label: 'المنشورات',
      icon: 'newspaper',
      badge: pendingReview,
      liveDot: false,
    },
    {
      id: 'notebook',
      label: 'كتابة',
      icon: 'pen-tool',
      badge: 0,
      liveDot: false,
    },
  ];

  // استوديو المونتاج الصحفي (أيقونة الطبقات الاحترافية)، أو «مباشر» لمن لا يملك صلاحية المونتاج
  if (canOpenDesigner) {
    items.push({
      id: 'designer',
      label: 'استوديو المونتاج',
      icon: 'layers',
      badge: 0,
      liveDot: false,
    });
  } else if (canAccessRoute(liveRouteId, state) || STUDIO_ROUTES?.[liveRouteId]) {
    items.push({
      id: liveRouteId,
      label: 'مباشر',
      icon: 'radio',
      badge: 0,
      liveDot: activeLive > 0,
    });
  }

  // أيقونة «المراسلات» تظهر في الشريط السفلي حصراً لمن يملك صلاحية المراسلات السرية
  if (canOpenChat) {
    items.push({
      id: chatRouteId,
      label: 'المراسلات السرية',
      icon: 'message-circle',
      badge: unreadChat,
      liveDot: false,
    });
  } else if (canOpenDesigner && (canAccessRoute(liveRouteId, state) || STUDIO_ROUTES?.[liveRouteId])) {
    items.push({
      id: liveRouteId,
      label: 'مباشر',
      icon: 'radio',
      badge: 0,
      liveDot: activeLive > 0,
    });
  }

  return items;
}

function buildDefaultDockHtml(state) {
  const currentRoute = state.ui?.currentRoute || 'dashboard';
  const navItems = buildPrimaryDockItems(state);

  const buttonsHtml = navItems
    .map((item) => {
      const isActive = currentRoute === item.id;
      const badgeHtml =
        item.badge > 0
          ? `<span class="hp-dock-badge" aria-label="${escapeAttr(String(item.badge))}">${
              item.badge > 99 ? '99+' : item.badge
            }</span>`
          : item.liveDot
          ? '<span class="hp-dock-dot" aria-hidden="true"></span>'
          : '';

      return `
        <button
          type="button"
          class="hp-dock-item is-icon-only ${isActive ? 'is-active' : ''}"
          data-dock-id="${escapeAttr(item.id)}"
          aria-label="${escapeAttr(item.label)}"
          title="${escapeAttr(item.label)}"
          aria-current="${isActive ? 'page' : 'false'}"
        >
          <span class="hp-dock-item-icon">
            ${iconHtml(item.icon, 'hp-icon')}
            ${badgeHtml}
          </span>
        </button>
      `;
    })
    .join('');

  return `
    <div class="hp-dock-shell hp-dock-wrap">
      <div class="hp-dock-capsule is-pure-icons">
        <nav class="hp-dock-nav is-pure-icons" data-dock-nav aria-label="التنقل الرئيسي للاستوديو">
          <span class="hp-dock-indicator" data-dock-indicator aria-hidden="true"></span>
          ${buttonsHtml}
        </nav>
      </div>
    </div>
  `;
}

// =============================================================================
// 3. بناء الشريط السياقي المتكيّف (بكامل خصائص الدفتر والشاشات الفرعية)
// =============================================================================

function renderAdaptiveItemHtml(item) {
  if (!item || typeof item !== 'object') return '';
  if (item.type === 'separator') {
    return '<span class="hp-dock-ctx-sep" aria-hidden="true"></span>';
  }

  const classes = ['hp-dock-act-btn', 'hp-dock-ctx-btn'];
  if (item.variant === 'primary') classes.push('is-primary');
  else if (item.variant === 'soft') classes.push('is-soft');
  else if (item.variant === 'ghost') classes.push('is-ghost');
  else if (item.variant === 'danger') classes.push('is-danger');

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
  const numBadge = Math.max(0, Number(item.badge) || 0);
  const numBadgeHtml =
    numBadge > 0
      ? `<span class="hp-dock-badge">${numBadge > 99 ? '99+' : numBadge}</span>`
      : '';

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
      ${iconPart}${badgePart}${labelPart}${numBadgeHtml}
    </button>
  `;
}

function buildAdaptiveDockHtml(cfg) {
  if (cfg.collapsed) {
    return `
      <div class="hp-dock-shell hp-dock-wrap ${cfg.edgeToEdge ? 'is-edge-to-edge' : ''}">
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
          <div class="hp-dock-adaptive hp-dock-ctx-actions">
            ${startHtml ? `<div class="hp-dock-pin-start hp-dock-ctx-pin">${startHtml}</div>` : ''}
            ${itemsHtml}
            ${endHtml ? `<div class="hp-dock-pin-end hp-dock-ctx-pin">${endHtml}</div>` : ''}
          </div>
        `
      : `
          <div class="hp-dock-adaptive">
            ${startHtml ? `<div class="hp-dock-pin-start hp-dock-ctx-pin">${startHtml}</div>` : ''}
            <div class="hp-dock-scroll-mid hp-dock-ctx-scroll" data-dock-ctx-scroll>${itemsHtml}</div>
            ${endHtml ? `<div class="hp-dock-pin-end hp-dock-ctx-pin">${endHtml}</div>` : ''}
          </div>
        `;

  return `
    <div class="hp-dock-shell hp-dock-wrap ${cfg.edgeToEdge ? 'is-edge-to-edge' : ''}">
      <div data-dock-popover-slot ${cfg.popoverHtml ? '' : 'hidden'}></div>
      <div
        class="hp-dock-capsule is-adaptive ${cfg.crimsonTint ? 'is-crimson-tint' : ''}"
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
    state.auth?.status || '',
    state.ui?.currentRoute || '',
    state.ui?.previewAsJournalist ? '1' : '0',
    state.ui?.pendingReviewCount || 0,
    state.ui?.activeLiveCount || 0,
    state.ui?.unreadChatCount || 0,
    s.role || '',
    s.permissions?.canReview ? '1' : '0',
    s.permissions?.canUseDesigner ? '1' : '0',
    s.permissions?.canManageTemplates ? '1' : '0',
    s.permissions?.canUseSecretChat ? '1' : '0',
    state.settings?.systemFlags?.secretChatEnabled === false ? '0' : '1',
  ].join('|');
}

// =============================================================================
// 4. تركيب الشريط السفلي العصري المتكيّف وإرجاع دالة تنظيف شاملة
// =============================================================================

export function renderStudioDock(dockHost) {
  if (!dockHost) return () => {};
  ensureModernDockStylesheet();

  let disposed = false;
  let indicatorFrameId = 0;
  let popoverCleanup = null;
  let resizeObserver = null;
  let unsubChatRooms = null;
  let renderedMode = ''; // '' | 'default' | 'adaptive'
  let lastNavSignature = '';

  const syncChatBadgeSubscription = (state = getState()) => {
    const allowed = canUseSecretChat(state);
    if (allowed && !unsubChatRooms) {
      try {
        unsubChatRooms = subscribeSecretChatRooms({
          onData: () => {},
          onError: () => {},
        });
      } catch {
        unsubChatRooms = null;
      }
    } else if (!allowed && unsubChatRooms) {
      try {
        unsubChatRooms();
      } catch {
        // تجاهل
      }
      unsubChatRooms = null;
    }
  };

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

  const positionLiquidIndicator = (instant = false) => {
    if (activeAdaptiveConfig || disposed) return;
    if (indicatorFrameId) window.cancelAnimationFrame(indicatorFrameId);

    indicatorFrameId = window.requestAnimationFrame(() => {
      indicatorFrameId = 0;
      if (disposed || activeAdaptiveConfig) return;

      const nav = dockHost.querySelector('[data-dock-nav]');
      const indicator = dockHost.querySelector('[data-dock-indicator]');
      if (!(nav instanceof HTMLElement) || !(indicator instanceof HTMLElement)) return;

      const activeBtn = nav.querySelector('.hp-dock-item.is-active');
      if (!(activeBtn instanceof HTMLElement)) {
        indicator.classList.remove('is-ready');
        nav.classList.remove('has-indicator');
        return;
      }

      const navRect = nav.getBoundingClientRect();
      const btnRect = activeBtn.getBoundingClientRect();
      if (!navRect.width || !btnRect.width) return;

      const targetLeft = btnRect.left - navRect.left;

      if (instant) {
        const prevTransition = indicator.style.transition;
        indicator.style.transition = 'none';
        indicator.style.width = `${btnRect.width}px`;
        indicator.style.transform = `translate3d(${targetLeft}px, 0, 0)`;
        indicator.classList.add('is-ready');
        nav.classList.add('has-indicator');
        void indicator.offsetWidth;
        indicator.style.transition = prevTransition || '';
      } else {
        indicator.style.width = `${btnRect.width}px`;
        indicator.style.transform = `translate3d(${targetLeft}px, 0, 0)`;
        indicator.classList.add('is-ready');
        nav.classList.add('has-indicator');
      }
    });
  };

  const renderAdaptive = ({ preserveScroll = true } = {}) => {
    if (disposed) return;
    if (!activeAdaptiveConfig) {
      paintDefault(getState(), false);
      return;
    }

    const prevScrollEl = dockHost.querySelector('[data-dock-ctx-scroll]');
    const savedScrollLeft = preserveScroll && prevScrollEl ? prevScrollEl.scrollLeft : 0;

    renderedMode = 'adaptive';
    lastNavSignature = '';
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

  const paintDefault = (currentState = getState(), instantIndicator = false) => {
    if (disposed) return;
    if (!isActiveStaff(currentState)) {
      cleanupPopover();
      dockHost.innerHTML = '';
      renderedMode = '';
      lastNavSignature = '';
      return;
    }

    syncChatBadgeSubscription(currentState);

    const navItems = buildPrimaryDockItems(currentState);
    const currentRoute = currentState.ui?.currentRoute || 'dashboard';
    const nextSignature = navItems
      .map((i) => `${i.id}:${i.badge}:${i.liveDot ? 1 : 0}`)
      .join('|');

    // عند بقاء عناصر الشريط كما هي، نبدّل الحالة النشطة فقط لينزلق المؤشر القرمزي بسلاسة
    if (renderedMode === 'default' && nextSignature === lastNavSignature) {
      dockHost.querySelectorAll('[data-dock-id]').forEach((btn) => {
        const id = btn.getAttribute('data-dock-id');
        const active = id === currentRoute;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-current', active ? 'page' : 'false');
      });
      positionLiquidIndicator(instantIndicator);
      return;
    }

    const wasDefault = renderedMode === 'default';
    renderedMode = 'default';
    lastNavSignature = nextSignature;
    cleanupPopover();
    dockHost.innerHTML = buildDefaultDockHtml(currentState);
    renderIcons(dockHost);
    positionLiquidIndicator(instantIndicator || !wasDefault);
  };

  const paint = (currentState = getState(), instantIndicator = false) => {
    if (activeAdaptiveConfig) {
      renderAdaptive({ preserveScroll: true });
      return;
    }
    paintDefault(currentState, instantIndicator);
  };

  dockController = {
    renderAdaptive,
    renderPopoverOnly: mountPopoverContent,
    renderDefault: (instant = false) => paintDefault(getState(), instant),
  };

  paint(getState(), true);

  // ---------------------------------------------------------------------------
  // منع فقدان تحديد النص عند النقر على أزرار التنسيق في الدفتر الأبيض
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
  // التفاعل المغناطيسي الناعم على أجهزة الفأرة واللمس
  // ---------------------------------------------------------------------------
  const resetItemMagnet = (item) => {
    if (!(item instanceof HTMLElement)) return;
    item.style.removeProperty('--mag-x');
    item.style.removeProperty('--mag-y');
  };

  const applyItemMagnet = (item, clientX, clientY) => {
    if (!(item instanceof HTMLElement)) return;
    const rect = item.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const relX = (clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const relY = (clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    const pullX = Math.max(-3.5, Math.min(3.5, relX * 3.5));
    const pullY = Math.max(-2.5, Math.min(2.5, relY * 2.5));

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

  // ---------------------------------------------------------------------------
  // معالجة النقر (زر الاستعادة + الأدوات السياقية + التنقل الرئيسي)
  // ---------------------------------------------------------------------------
  const onClick = async (event) => {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl) return;

    // 1) زر استعادة الشريط السياقي بعد طيّه في الدفتر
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

    // 3) أزرار التنقل الرئيسي العصري
    const btn = targetEl.closest('[data-dock-id]');
    if (!(btn instanceof HTMLButtonElement)) return;

    const dockId = btn.getAttribute('data-dock-id');

    try {
      if (typeof navigator.vibrate === 'function') navigator.vibrate(8);
    } catch {
      // تجاهل
    }

    if (dockId) {
      await navigateTo(dockId);
    }
  };

  const onResize = () => {
    if (!activeAdaptiveConfig) {
      positionLiquidIndicator(true);
    }
  };

  const onKeydown = (event) => {
    if (event.key !== 'Escape') return;
    if (activeAdaptiveConfig && activeAdaptiveConfig.popoverHtml) {
      event.preventDefault();
      setAdaptiveDockPopover('');
    }
  };

  // إعادة ضبط الشريط تلقائياً عند الانتقال بين الشاشات
  const onRouteWillChange = () => {
    delete document.body.dataset.dockHidden;
    delete document.body.dataset.chatRoom;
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

  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      if (!activeAdaptiveConfig) positionLiquidIndicator(true);
    });
    resizeObserver.observe(dockHost);
  }

  const unsubscribe = subscribeState((nextState) => {
    if (!activeAdaptiveConfig) {
      paintDefault(nextState, false);
    }
  }, selectDockRenderKey);

  return () => {
    disposed = true;
    if (indicatorFrameId) window.cancelAnimationFrame(indicatorFrameId);
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (unsubChatRooms) {
      try {
        unsubChatRooms();
      } catch {
        // تجاهل
      }
      unsubChatRooms = null;
    }
    cleanupPopover();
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
