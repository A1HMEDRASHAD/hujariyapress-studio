// =============================================================================
// شاشة «غرفة الأخبار الرئيسية» — استوديو حجرية برس (Hujariya Press)
// لوحة قيادة يومية حية: مؤشرات فورية + طابور المراجعة + المعاد للتعديل + العاجل والمثبّت
// اختصارات مفلترة بالصلاحيات (المراسلات السرية تبقى في البانر العلوي فقط)
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import {
  checkBridgeHealth,
  generateVapidKeysOnBridge,
  refreshBridgeCors,
} from '../../config/bridge-client.js';
import {
  ORG_INFO,
  PERMISSION_KEYS,
  POST_STATUSES,
  POST_STATUS_META,
  ROLE_META,
  STUDIO_ROUTES,
} from '../../config/constants.js';
import { openDiagnostics } from '../../core/diagnostics.js';
import { canAccessRoute, navigateTo } from '../../core/router.js';
import { formatSmartDateTimeAr } from '../../core/smart-calendar.js';
import {
  getEffectiveRole,
  getState,
  hasPermission,
  isAdmin,
  isDeveloper,
  isRootUser,
  subscribeState,
} from '../../core/state.js';
import {
  confirmModal,
  copyToClipboard,
  escapeAttr,
  escapeHtml,
  formatRelativeTimeAr,
  iconHtml,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import {
  canCurrentUserReviewPosts,
  getFavoritePostIds,
  subscribeStudioPosts,
} from '../../services/posts-service.js';

const ARCHIVED_STATUS = POST_STATUSES?.ARCHIVED || 'archived';

// =============================================================================
// 1. تحميل ملف التنسيقات والأدوات المساعدة
// =============================================================================

function ensureDashboardStylesheet() {
  if (document.getElementById('hp-dashboard-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-dashboard-css';
  link.rel = 'stylesheet';
  link.href = './css/dashboard.css';
  document.head.appendChild(link);
}

function getArabicGreetingPrefix() {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 12) return 'صباح الخير';
  return 'مساء الخير';
}

function formatCompactCount(num) {
  const n = Math.max(0, Number(num) || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}م`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}ألف`;
  return String(n);
}

function getStatusMiniMeta(post) {
  if (post.isReturnedForRevision) {
    return { label: 'معاد للتعديل', cls: 'is-returned' };
  }
  switch (post.status) {
    case POST_STATUSES.PUBLISHED:
      return {
        label: POST_STATUS_META?.[POST_STATUSES.PUBLISHED]?.label || 'منشور',
        cls: 'is-published',
      };
    case POST_STATUSES.REVIEW:
      return {
        label: POST_STATUS_META?.[POST_STATUSES.REVIEW]?.label || 'للمراجعة',
        cls: 'is-review',
      };
    case POST_STATUSES.SCHEDULED:
      return {
        label: POST_STATUS_META?.[POST_STATUSES.SCHEDULED]?.label || 'مجدول',
        cls: 'is-scheduled',
      };
    case ARCHIVED_STATUS:
      return {
        label: POST_STATUS_META?.[ARCHIVED_STATUS]?.label || 'مؤرشف',
        cls: '',
      };
    default:
      return {
        label: POST_STATUS_META?.[POST_STATUSES.DRAFT]?.label || 'مسودة',
        cls: '',
      };
  }
}

function buildFeedItemHtml(post, { showReviewNote = false, showAuthor = false } = {}) {
  const st = getStatusMiniMeta(post);
  const timeText = formatRelativeTimeAr(
    post.publishedAt || post.updatedAt || post.createdAt
  );
  const schedText =
    post.status === POST_STATUSES.SCHEDULED && post.scheduledFor
      ? formatSmartDateTimeAr(post.scheduledFor)
      : '';

  return `
    <button type="button" class="db-feed-item" data-db-open-post="${escapeAttr(post.id)}">
      <span class="db-feed-thumb">
        ${
          post.coverImageUrl
            ? `<img src="${escapeAttr(post.coverImageUrl)}" alt="" loading="lazy">`
            : iconHtml('newspaper', 'hp-icon')
        }
      </span>

      <span class="db-feed-body">
        <span class="db-feed-top">
          <span class="db-mini-badge ${st.cls}">${escapeHtml(st.label)}</span>
          ${
            post.isBreaking
              ? '<span class="db-mini-badge is-breaking">عاجل</span>'
              : ''
          }
          ${
            post.isPinned
              ? '<span class="db-mini-badge is-pinned">مثبّت</span>'
              : ''
          }
          <span class="db-mini-badge">${escapeHtml(post.sectionName)}</span>
        </span>

        <span class="db-feed-title">${escapeHtml(post.title || 'منشور بدون عنوان')}</span>

        ${
          showReviewNote && post.reviewNote
            ? `<span class="db-feed-note">ملاحظة المراجعة: ${escapeHtml(post.reviewNote)}</span>`
            : ''
        }

        <span class="db-feed-meta">
          ${
            showAuthor && post.authorName
              ? `<span>${escapeHtml(post.authorName)}</span><span>•</span>`
              : ''
          }
          <span>${escapeHtml(schedText || timeText || 'الآن')}</span>
          <span>•</span>
          <span>${escapeHtml(formatCompactCount(post.viewsCount))} مشاهدة</span>
        </span>
      </span>

      <span class="db-feed-arrow" aria-hidden="true">
        ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
      </span>
    </button>
  `;
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «غرفة الأخبار الرئيسية»
// =============================================================================

export async function renderDashboardView(container) {
  if (!container) return () => {};
  ensureDashboardStylesheet();

  let disposed = false;
  let isLoading = true;
  let loadError = '';
  let posts = [];

  const buildShortcuts = (state, pendingReviewCount) => {
    const canManageStaff =
      isAdmin(state) || hasPermission('canDelegatePermissions', state);

    const candidates = [
      {
        id: 'notebook',
        label: 'كتابة خبر',
        icon: 'pen-tool',
        isPrimary: true,
        badge: 0,
      },
      {
        id: 'posts',
        label: canCurrentUserReviewPosts(state) ? 'المنشورات والمراجعة' : 'منشوراتي',
        icon: 'newspaper',
        badge: canCurrentUserReviewPosts(state) ? pendingReviewCount : 0,
      },
      {
        id: 'designer',
        label: STUDIO_ROUTES.designer?.title || 'مونتاج الصور',
        icon: STUDIO_ROUTES.designer?.icon || 'image',
        badge: 0,
      },
      {
        id: 'dossiers',
        label: STUDIO_ROUTES.dossiers?.title || 'ملفات القضايا',
        icon: STUDIO_ROUTES.dossiers?.icon || 'folder-kanban',
        badge: 0,
      },
      {
        id: 'live',
        label: STUDIO_ROUTES.live?.title || 'التغطيات الحية',
        icon: STUDIO_ROUTES.live?.icon || 'radio',
        badge: Number(state.ui?.activeLiveCount) || 0,
      },
      ...(canManageStaff
        ? [
            {
              id: 'staff',
              label: STUDIO_ROUTES.staff?.title || 'الكادر والصلاحيات',
              icon: STUDIO_ROUTES.staff?.icon || 'users',
              badge: 0,
            },
          ]
        : []),
      ...(isDeveloper(state)
        ? [
            {
              id: 'developer',
              label: STUDIO_ROUTES.developer?.title || 'مركز المطور',
              icon: STUDIO_ROUTES.developer?.icon || 'sliders-horizontal',
              badge: 0,
            },
          ]
        : []),
      {
        id: 'profile',
        label: STUDIO_ROUTES.profile?.title || 'حسابي والأمان',
        icon: STUDIO_ROUTES.profile?.icon || 'user-cog',
        badge: 0,
      },
    ];

    // فلترة صارمة بالصلاحيات (المراسلات السرية مستبعدة عمداً لتبقى في البانر العلوي فقط)
    return candidates.filter((item) => canAccessRoute(item.id, state));
  };

  const paintLiveSections = () => {
    if (disposed) return;

    const state = getState();
    const canReview = canCurrentUserReviewPosts(state);
    const favCount = getFavoritePostIds(state).length;
    const activePermsCount = PERMISSION_KEYS.filter((k) => hasPermission(k, state)).length;

    const reviewPosts = [];
    const publishedPosts = [];
    const scheduledPosts = [];
    const draftPosts = [];
    const returnedPosts = [];
    const spotlightPosts = [];
    let totalViews = 0;

    for (const p of posts) {
      totalViews += p.viewsCount || 0;

      if (p.status === POST_STATUSES.REVIEW) reviewPosts.push(p);
      else if (p.status === POST_STATUSES.PUBLISHED) publishedPosts.push(p);
      else if (p.status === POST_STATUSES.SCHEDULED) scheduledPosts.push(p);
      else if (p.status === POST_STATUSES.DRAFT) draftPosts.push(p);

      if (p.isReturnedForRevision) returnedPosts.push(p);
      if (p.isBreaking || p.isPinned) spotlightPosts.push(p);
    }

    scheduledPosts.sort((a, b) => {
      const aMs = a.scheduledFor ? a.scheduledFor.getTime() : Number.MAX_SAFE_INTEGER;
      const bMs = b.scheduledFor ? b.scheduledFor.getTime() : Number.MAX_SAFE_INTEGER;
      return aMs - bMs;
    });

    // 1) تحديث زر غرفة المراجعة العلوي
    const reviewCtaCount = container.querySelector('[data-db-cta-review-count]');
    if (reviewCtaCount) {
      reviewCtaCount.textContent = reviewPosts.length > 0 ? ` (${reviewPosts.length})` : '';
    }

    // 2) شبكة المؤشرات الرباعية (تتكيّف مع دور المراجع مقابل المحرر)
    const kpiHost = container.querySelector('[data-db-kpi-host]');
    if (kpiHost) {
      const kpis = canReview
        ? [
            {
              tab: POST_STATUSES.REVIEW,
              icon: 'clipboard-check',
              value: reviewPosts.length,
              label: 'غرفة المراجعة',
              sub: reviewPosts.length > 0 ? 'تنتظر قرارك' : 'لا توجد مواد معلّقة',
              attention: reviewPosts.length > 0,
            },
            {
              tab: POST_STATUSES.PUBLISHED,
              icon: 'check-circle-2',
              value: publishedPosts.length,
              label: 'المنشور',
              sub: `${formatCompactCount(totalViews)} مشاهدة`,
              attention: false,
            },
            {
              tab: POST_STATUSES.SCHEDULED,
              icon: 'calendar-clock',
              value: scheduledPosts.length,
              label: 'المجدول',
              sub: scheduledPosts.length > 0 ? 'مواعيد قادمة' : 'لا توجد جدولة',
              attention: false,
            },
            {
              tab: POST_STATUSES.DRAFT,
              icon: 'file-edit',
              value: draftPosts.length,
              label: 'المسودات',
              sub:
                returnedPosts.length > 0
                  ? `${returnedPosts.length} معادة للتعديل`
                  : 'قيد التحرير',
              attention: false,
            },
          ]
        : [
            {
              tab: POST_STATUSES.DRAFT,
              icon: 'file-edit',
              value: draftPosts.length,
              label: 'مسوداتي',
              sub:
                returnedPosts.length > 0
                  ? `${returnedPosts.length} تحتاج تعديلاً`
                  : 'جاهزة للاستكمال',
              attention: returnedPosts.length > 0,
            },
            {
              tab: POST_STATUSES.REVIEW,
              icon: 'clipboard-check',
              value: reviewPosts.length,
              label: 'قيد المراجعة',
              sub: 'لدى غرفة التحرير',
              attention: false,
            },
            {
              tab: POST_STATUSES.PUBLISHED,
              icon: 'check-circle-2',
              value: publishedPosts.length,
              label: 'منشوراتي',
              sub: `${formatCompactCount(totalViews)} مشاهدة`,
              attention: false,
            },
            {
              tab: 'favorites',
              icon: 'bookmark',
              value: favCount,
              label: 'المفضلة',
              sub: 'موادك المحفوظة',
              attention: false,
            },
          ];

      kpiHost.innerHTML = kpis
        .map(
          (k) => `
            <button
              type="button"
              class="db-kpi-card ${k.attention ? 'is-attention' : ''}"
              data-db-goto-posts-tab="${escapeAttr(k.tab)}"
            >
              <span class="db-kpi-top">
                <span class="db-kpi-icon">${iconHtml(k.icon, 'hp-icon hp-icon-sm')}</span>
                <span class="db-kpi-value">${isLoading ? '—' : k.value}</span>
              </span>
              <span class="db-kpi-label">${escapeHtml(k.label)}</span>
              <span class="db-kpi-sub">${escapeHtml(k.sub)}</span>
            </button>
          `
        )
        .join('');
      renderIcons(kpiHost);
    }

    // 3) شبكة الاختصارات السريعة المفلترة حسب الصلاحيات
    const shortcutsHost = container.querySelector('[data-db-shortcuts-host]');
    if (shortcutsHost) {
      const shortcuts = buildShortcuts(state, reviewPosts.length);
      shortcutsHost.innerHTML = shortcuts
        .map(
          (s) => `
            <button
              type="button"
              class="db-shortcut-tile ${s.isPrimary ? 'is-primary' : ''}"
              data-db-route="${escapeAttr(s.id)}"
            >
              ${
                s.badge > 0
                  ? `<span class="db-shortcut-badge">${s.badge > 99 ? '99+' : s.badge}</span>`
                  : ''
              }
              <span class="db-shortcut-icon">${iconHtml(s.icon, 'hp-icon')}</span>
              <span class="db-shortcut-label">${escapeHtml(s.label)}</span>
            </button>
          `
        )
        .join('');
      renderIcons(shortcutsHost);
    }

    // 4) تنبيه المواد المعادة للتعديل (يظهر فقط عند وجود مواد معادة بملاحظة)
    const returnedHost = container.querySelector('[data-db-returned-host]');
    if (returnedHost) {
      if (!isLoading && returnedPosts.length > 0) {
        returnedHost.hidden = false;
        returnedHost.innerHTML = `
          <section class="db-section is-danger-tint">
            <div class="db-section-head">
              <h2 class="db-section-title">
                ${iconHtml('rotate-ccw', 'hp-icon hp-icon-sm')}
                <span>مواد معادة بملاحظة تحريرية (${returnedPosts.length})</span>
              </h2>
              <button type="button" class="db-link-btn" data-db-goto-posts-tab="${POST_STATUSES.DRAFT}">
                <span>عرض الكل</span>
                ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
              </button>
            </div>
            <div class="db-feed-list">
              ${returnedPosts
                .slice(0, 3)
                .map((p) => buildFeedItemHtml(p, { showReviewNote: true, showAuthor: canReview }))
                .join('')}
            </div>
          </section>
        `;
        renderIcons(returnedHost);
      } else {
        returnedHost.hidden = true;
        returnedHost.innerHTML = '';
      }
    }

    // 5) طابور غرفة المراجعة العاجل (للمدققين والإدارة والمطور فقط)
    const reviewQueueHost = container.querySelector('[data-db-review-host]');
    if (reviewQueueHost) {
      if (canReview && !isLoading && reviewPosts.length > 0) {
        reviewQueueHost.hidden = false;
        reviewQueueHost.innerHTML = `
          <section class="db-section is-warning-tint">
            <div class="db-section-head">
              <h2 class="db-section-title">
                ${iconHtml('clipboard-check', 'hp-icon hp-icon-sm')}
                <span>طابور غرفة المراجعة (${reviewPosts.length})</span>
              </h2>
              <button type="button" class="db-link-btn" data-db-goto-posts-tab="${POST_STATUSES.REVIEW}">
                <span>فتح الغرفة</span>
                ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
              </button>
            </div>
            <div class="db-feed-list">
              ${reviewPosts
                .slice(0, 4)
                .map((p) => buildFeedItemHtml(p, { showReviewNote: true, showAuthor: true }))
                .join('')}
            </div>
          </section>
        `;
        renderIcons(reviewQueueHost);
      } else {
        reviewQueueHost.hidden = true;
        reviewQueueHost.innerHTML = '';
      }
    }

    // 6) شريط العاجل والمثبّت (إن وُجد)
    const spotlightHost = container.querySelector('[data-db-spotlight-host]');
    if (spotlightHost) {
      if (!isLoading && spotlightPosts.length > 0) {
        spotlightHost.hidden = false;
        spotlightHost.innerHTML = `
          <section class="db-section">
            <div class="db-section-head">
              <h2 class="db-section-title">
                ${iconHtml('zap', 'hp-icon hp-icon-sm')}
                <span>في الصدارة الآن (العاجل والمثبّت)</span>
              </h2>
              <button type="button" class="db-link-btn" data-db-goto-posts-tab="all">
                <span>المنشورات</span>
                ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
              </button>
            </div>
            <div class="db-spotlight-rail">
              ${spotlightPosts
                .slice(0, 6)
                .map(
                  (p) => `
                    <button
                      type="button"
                      class="db-spotlight-card ${p.isBreaking ? 'is-breaking' : ''}"
                      data-db-open-post="${escapeAttr(p.id)}"
                    >
                      <span class="db-feed-top">
                        ${
                          p.isBreaking
                            ? '<span class="db-mini-badge is-breaking">عاجل</span>'
                            : ''
                        }
                        ${
                          p.isPinned
                            ? '<span class="db-mini-badge is-pinned">مثبّت</span>'
                            : ''
                        }
                        <span class="db-mini-badge">${escapeHtml(p.sectionName)}</span>
                      </span>
                      <span class="db-feed-title">${escapeHtml(p.title || 'منشور بدون عنوان')}</span>
                      <span class="db-feed-meta">
                        <span>${escapeHtml(formatRelativeTimeAr(p.publishedAt || p.updatedAt))}</span>
                        <span>•</span>
                        <span>${escapeHtml(formatCompactCount(p.viewsCount))} مشاهدة</span>
                      </span>
                    </button>
                  `
                )
                .join('')}
            </div>
          </section>
        `;
        renderIcons(spotlightHost);
      } else {
        spotlightHost.hidden = true;
        spotlightHost.innerHTML = '';
      }
    }

    // 7) أحدث المنشورات (العمود الأول)
    const recentHost = container.querySelector('[data-db-recent-host]');
    if (recentHost) {
      if (isLoading) {
        recentHost.innerHTML = `
          <div class="db-feed-list">
            <div class="db-skeleton"></div>
            <div class="db-skeleton"></div>
            <div class="db-skeleton"></div>
          </div>
        `;
      } else if (loadError) {
        recentHost.innerHTML = `
          <div class="db-empty-box">
            ${iconHtml('wifi-off', 'hp-icon')}
            <span>${escapeHtml(loadError)}</span>
          </div>
        `;
        renderIcons(recentHost);
      } else if (posts.length === 0) {
        recentHost.innerHTML = `
          <div class="db-empty-box">
            ${iconHtml('newspaper', 'hp-icon')}
            <span>لا توجد مواد محفوظة بعد. ابدأ بكتابة أول خبر من الدفتر الأبيض.</span>
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-db-route="notebook">
              ${iconHtml('pen-tool', 'hp-icon hp-icon-sm')}
              <span>كتابة خبر جديد</span>
            </button>
          </div>
        `;
        renderIcons(recentHost);
      } else {
        recentHost.innerHTML = `
          <div class="db-feed-list">
            ${posts
              .slice(0, 6)
              .map((p) => buildFeedItemHtml(p, { showReviewNote: false, showAuthor: canReview }))
              .join('')}
          </div>
        `;
        renderIcons(recentHost);
      }
    }

    // 8) العمود الثاني: المجدول القادم + ملخص الجلسة
    const sideHost = container.querySelector('[data-db-side-host]');
    if (sideHost) {
      const scheduledBlock =
        scheduledPosts.length > 0
          ? `
            <section class="db-section">
              <div class="db-section-head">
                <h2 class="db-section-title">
                  ${iconHtml('calendar-clock', 'hp-icon hp-icon-sm')}
                  <span>النشر المجدول القادم (${scheduledPosts.length})</span>
                </h2>
                <button type="button" class="db-link-btn" data-db-goto-posts-tab="${POST_STATUSES.SCHEDULED}">
                  <span>الكل</span>
                  ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
                </button>
              </div>
              <div class="db-feed-list">
                ${scheduledPosts
                  .slice(0, 3)
                  .map((p) => buildFeedItemHtml(p, { showAuthor: canReview }))
                  .join('')}
              </div>
            </section>
          `
          : '';

      sideHost.innerHTML = `
        ${scheduledBlock}
        <section class="db-section">
          <div class="db-section-head">
            <h2 class="db-section-title">
              ${iconHtml('shield-check', 'hp-icon hp-icon-sm')}
              <span>ملخص الجلسة والعمل</span>
            </h2>
            <button type="button" class="db-link-btn" data-db-goto-posts-tab="favorites">
              <span>المفضلة (${favCount})</span>
              ${iconHtml('bookmark', 'hp-icon hp-icon-sm')}
            </button>
          </div>
          <div class="hp-section-grid">
            <div class="hp-stat-tile">
              <span class="hp-stat-label">حالة الجهاز</span>
              <span class="hp-stat-value" style="color:var(--hp-success);">موثوق — دخول مباشر</span>
            </div>
            <div class="hp-stat-tile">
              <span class="hp-stat-label">الصلاحيات النشطة</span>
              <span class="hp-stat-value">${activePermsCount} / ${PERMISSION_KEYS.length} صلاحية</span>
            </div>
            <div class="hp-stat-tile">
              <span class="hp-stat-label">إجمالي المشاهدات</span>
              <span class="hp-stat-value">${escapeHtml(formatCompactCount(totalViews))}</span>
            </div>
            <div class="hp-stat-tile">
              <span class="hp-stat-label">النشر الافتراضي</span>
              <span class="hp-stat-value">${escapeHtml(ORG_INFO.defaultAuthorName)}</span>
            </div>
          </div>
        </section>
      `;
      renderIcons(sideHost);
    }
  };

  // ===========================================================================
  // 3. الرسم المبدئي للهيكل الثابت لغرفة الأخبار
  // ===========================================================================

  const initState = getState();
  const staff = initState.auth?.staff || {};
  const user = initState.auth?.user || {};
  const effectiveRole = getEffectiveRole(initState);
  const roleInfo = ROLE_META[effectiveRole] || ROLE_META.correspondent;
  const canReview = canCurrentUserReviewPosts(initState);
  const devMode = isDeveloper(initState);
  const rootFlag = isRootUser(initState);
  const displayName = staff.displayName || user.displayName || 'عضو الكادر';
  const isOnline = initState.boot?.online !== false;
  const todayArabic = formatSmartDateTimeAr(new Date(), { includeTime: false });

  container.innerHTML = `
    <div class="db-page">
      <section class="db-hero">
        <div class="db-hero-top">
          <div>
            <div class="db-hero-badges">
              <span class="hp-badge ${escapeAttr(roleInfo.badgeClass)}">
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
              <span class="db-live-pill" data-db-online-pill>
                <span class="db-live-dot ${isOnline ? '' : 'is-offline'}" data-db-online-dot></span>
                <span data-db-online-text>${isOnline ? 'مزامنة حية' : 'وضع محلي'}</span>
              </span>
            </div>

            <h1 class="db-greeting">${escapeHtml(getArabicGreetingPrefix())}، ${escapeHtml(
    displayName
  )}</h1>

            <div class="db-date-line">
              ${iconHtml('calendar', 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(todayArabic)}</span>
            </div>
          </div>
        </div>

        <div class="db-hero-cta">
          <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-db-route="notebook">
            ${iconHtml('pen-tool', 'hp-icon hp-icon-sm')}
            <span>كتابة خبر جديد</span>
          </button>
          <button
            type="button"
            class="hp-btn hp-btn-soft hp-btn-sm"
            data-db-goto-posts-tab="${canReview ? POST_STATUSES.REVIEW : 'all'}"
          >
            ${iconHtml(canReview ? 'clipboard-check' : 'newspaper', 'hp-icon hp-icon-sm')}
            <span>${canReview ? 'غرفة المراجعة' : 'منشوراتي'}<span data-db-cta-review-count></span></span>
          </button>
        </div>
      </section>

      <div class="db-kpi-grid" data-db-kpi-host></div>

      <div data-db-returned-host hidden></div>
      <div data-db-review-host hidden></div>
      <div data-db-spotlight-host hidden></div>

      <section class="db-section">
        <div class="db-section-head">
          <h2 class="db-section-title">
            ${iconHtml('layout-grid', 'hp-icon hp-icon-sm')}
            <span>وصول سريع لأقسام الاستوديو</span>
          </h2>
        </div>
        <div class="db-shortcuts-grid" data-db-shortcuts-host></div>
      </section>

      <div class="db-two-col">
        <section class="db-section">
          <div class="db-section-head">
            <h2 class="db-section-title">
              ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
              <span>${canReview ? 'أحدث حركة المنشورات' : 'أحدث موادي'}</span>
            </h2>
            <button type="button" class="db-link-btn" data-db-goto-posts-tab="all">
              <span>عرض الكل</span>
              ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
            </button>
          </div>
          <div data-db-recent-host></div>
        </section>

        <div style="display:flex;flex-direction:column;gap:14px;" data-db-side-host></div>
      </div>

      ${
        devMode
          ? `
            <details class="db-dev-fold">
              <summary>
                <span style="display:inline-flex;align-items:center;gap:8px;">
                  ${iconHtml('wrench', 'hp-icon hp-icon-sm')}
                  <span>أدوات المطور اليدوية</span>
                </span>
                ${iconHtml('chevron-down', 'hp-icon hp-icon-sm')}
              </summary>

              <div class="db-dev-body">
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-db-dev="check-bridge">
                    ${iconHtml('activity', 'hp-icon hp-icon-sm')}
                    <span>فحص الجسر السحابي</span>
                  </button>
                  <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-db-dev="sync-cors">
                    ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
                    <span>مزامنة CORS</span>
                  </button>
                  <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-db-dev="open-diag">
                    ${iconHtml('stethoscope', 'hp-icon hp-icon-sm')}
                    <span>الفاحص الجراحي</span>
                  </button>
                  <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-db-dev="generate-vapid">
                    ${iconHtml('key-round', 'hp-icon hp-icon-sm')}
                    <span>توليد VAPID</span>
                  </button>
                </div>
                <div id="db-dev-output"></div>
              </div>
            </details>
          `
          : ''
      }
    </div>
  `;

  renderIcons(container);
  paintLiveSections();

  // ===========================================================================
  // 4. الاشتراك اللحظي في المنشورات وحالة الاتصال
  // ===========================================================================

  const unsubscribePosts = subscribeStudioPosts({
    maxItems: 120,
    onData: (list) => {
      if (disposed) return;
      isLoading = false;
      loadError = '';
      posts = list;
      paintLiveSections();
    },
    onError: (err) => {
      if (disposed) return;
      isLoading = false;
      loadError = err?.message || 'تعذّر الاتصال بقاعدة البيانات حالياً.';
      paintLiveSections();
    },
  });

  const unsubscribeOnline = subscribeState(
    (s) => {
      if (disposed) return;
      const online = s.boot?.online !== false;
      const dot = container.querySelector('[data-db-online-dot]');
      const txt = container.querySelector('[data-db-online-text]');
      if (dot) dot.classList.toggle('is-offline', !online);
      if (txt) txt.textContent = online ? 'مزامنة حية' : 'وضع محلي';
    },
    (s) => s.boot?.online
  );

  // ===========================================================================
  // 5. معالجة أحداث النقر والتنقل وأدوات المطور اليدوية
  // ===========================================================================

  const onClick = async (event) => {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl) return;

    // 1) فتح منشور مباشرة داخل «استوديو المنشور المستقل»
    const postBtn = targetEl.closest('[data-db-open-post]');
    if (postBtn instanceof HTMLButtonElement) {
      const postId = postBtn.getAttribute('data-db-open-post') || '';
      if (postId) {
        await navigateTo('posts', { postId });
      }
      return;
    }

    // 2) الانتقال المباشر لتبويب معين في شاشة المنشورات
    const tabBtn = targetEl.closest('[data-db-goto-posts-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const tab = tabBtn.getAttribute('data-db-goto-posts-tab') || 'all';
      await navigateTo('posts', tab === 'all' ? {} : { tab });
      return;
    }

    // 3) الانتقال لأي مسار من شبكة الاختصارات
    const routeBtn = targetEl.closest('[data-db-route]');
    if (routeBtn instanceof HTMLButtonElement) {
      const routeId = routeBtn.getAttribute('data-db-route') || '';
      if (routeId) {
        await navigateTo(routeId);
      }
      return;
    }

    // 4) أدوات المطور اليدوية المطوية
    const devBtn = targetEl.closest('[data-db-dev]');
    if (devBtn instanceof HTMLButtonElement) {
      const op = devBtn.getAttribute('data-db-dev');
      const devOutput = container.querySelector('#db-dev-output');

      if (op === 'open-diag') {
        openDiagnostics();
        return;
      }

      if (op === 'check-bridge') {
        setButtonBusy(devBtn, true, 'جارٍ الفحص...');
        try {
          const health = await checkBridgeHealth({ timeoutMs: 10000 });
          if (disposed) return;
          const checks = health?.checks || {};
          if (devOutput) {
            devOutput.innerHTML = `
              <div class="login-alert login-alert-info" style="margin-bottom:0;">
                ${iconHtml('check-circle-2', 'hp-icon')}
                <span>الجسر السحابي متصل (v${escapeHtml(health?.version || '1.0.0')}) — R2: ${
              checks.r2BucketBound ? 'مربوط' : 'غير مربوط'
            } | VAPID: ${checks.vapidConfigured ? 'جاهز' : 'غير مهيأ'}</span>
              </div>
            `;
            renderIcons(devOutput);
          }
        } catch (err) {
          if (!disposed) {
            showToast(err?.message || 'تعذّر الاتصال بالجسر السحابي.', { type: 'error' });
          }
        } finally {
          if (!disposed) setButtonBusy(devBtn, false);
        }
        return;
      }

      if (op === 'sync-cors') {
        setButtonBusy(devBtn, true, 'جارٍ المزامنة...');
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
          if (!disposed) setButtonBusy(devBtn, false);
        }
        return;
      }

      if (op === 'generate-vapid') {
        const ok = await confirmModal({
          title: 'توليد مفاتيح VAPID جديدة',
          icon: 'key-round',
          tone: 'warning',
          message: 'سيتطلب ذلك تحديث المفاتيح داخل Cloudflare. هل تريد المتابعة؟',
          confirmText: 'توليد',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;

        setButtonBusy(devBtn, true, 'جارٍ التوليد...');
        try {
          const keys = await generateVapidKeysOnBridge();
          if (disposed || !devOutput) return;
          devOutput.innerHTML = `
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-db-copy-v="pub">نسخ VAPID_PUBLIC_KEY</button>
              <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-db-copy-v="priv">نسخ VAPID_PRIVATE_KEY</button>
            </div>
          `;
          devOutput
            .querySelector('[data-db-copy-v="pub"]')
            ?.addEventListener('click', () =>
              copyToClipboard(keys.vapidPublicKey, 'تم نسخ المفتاح العام.')
            );
          devOutput
            .querySelector('[data-db-copy-v="priv"]')
            ?.addEventListener('click', () =>
              copyToClipboard(keys.vapidPrivateKey, 'تم نسخ المفتاح الخاص.')
            );
        } catch (err) {
          if (!disposed) showToast(err?.message || 'تعذّر توليد المفاتيح.', { type: 'error' });
        } finally {
          if (!disposed) setButtonBusy(devBtn, false);
        }
      }
    }
  };

  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    if (typeof unsubscribePosts === 'function') unsubscribePosts();
    if (typeof unsubscribeOnline === 'function') unsubscribeOnline();
    container.removeEventListener('click', onClick);
  };
}

export default renderDashboardView;

// === END OF js/views/dashboard/dashboard.js ===
