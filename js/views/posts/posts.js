// =============================================================================
// شاشة «المنشورات وغرفة المراجعة» + «استوديو المنشور المستقل» — استوديو حجرية برس
// بطاقات زجاجية منحنية (16:9) بإحصاءات مبدئية + استوديو متكامل لكل منشور
// بحث ذكي خوارزمي + تقويم عربي ذكي + شريط سفلي متكيّف + تثبيت وتمييز ومفضلة
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import {
  AUTHOR_VISIBILITY,
  DEFAULT_SECTIONS,
  ORG_INFO,
  POST_STATUSES,
  POST_STATUS_META,
} from '../../config/constants.js';
import { navigateTo } from '../../core/router.js';
import {
  formatSmartDateTimeAr,
  openSmartCalendar,
} from '../../core/smart-calendar.js';
import { createSmartSearchIndex } from '../../core/smart-search.js';
import { getState } from '../../core/state.js';
import {
  confirmModal,
  copyToClipboard,
  escapeAttr,
  escapeHtml,
  formatRelativeTimeAr,
  iconHtml,
  promptModal,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import {
  approveAndPublishPost,
  approveAndSchedulePost,
  archivePost,
  canCurrentUserDeletePost,
  canCurrentUserEditPost,
  canCurrentUserPinOrFeature,
  canCurrentUserPublishDirectly,
  canCurrentUserReviewPosts,
  canCurrentUserToggleBreaking,
  deletePostById,
  getFavoritePostIds,
  renderBodyToSafeHtml,
  restorePostToDraft,
  returnPostForRevision,
  subscribeStudioPosts,
  toggleFavoritePost,
  togglePostBreaking,
  togglePostFeatured,
  togglePostPinned,
} from '../../services/posts-service.js';
import { clearAdaptiveDock, setAdaptiveDock } from '../../shell/dock.js';

const DOCK_ID = 'post-studio';
const ARCHIVED_STATUS = POST_STATUSES?.ARCHIVED || 'archived';

// =============================================================================
// 1. تحميل ملف التنسيقات والأدوات المساعدة للأرقام والشارات
// =============================================================================

function ensurePostsStylesheet() {
  if (document.getElementById('hp-posts-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-posts-css';
  link.rel = 'stylesheet';
  link.href = './css/posts.css';
  document.head.appendChild(link);
}

function formatCompactCount(num) {
  const n = Math.max(0, Number(num) || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}م`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}ألف`;
  return String(n);
}

function getStatusVisual(post) {
  if (post.isReturnedForRevision) {
    return {
      label: 'معاد للتعديل',
      pillClass: 'is-returned',
      icon: 'rotate-ccw',
    };
  }

  switch (post.status) {
    case POST_STATUSES.PUBLISHED:
      return {
        label: POST_STATUS_META?.[POST_STATUSES.PUBLISHED]?.label || 'منشور',
        pillClass: 'is-published',
        icon: 'check-circle-2',
      };
    case POST_STATUSES.REVIEW:
      return {
        label: POST_STATUS_META?.[POST_STATUSES.REVIEW]?.label || 'بانتظار المراجعة',
        pillClass: 'is-review',
        icon: 'clipboard-check',
      };
    case POST_STATUSES.SCHEDULED:
      return {
        label: POST_STATUS_META?.[POST_STATUSES.SCHEDULED]?.label || 'مجدول',
        pillClass: 'is-scheduled',
        icon: 'calendar-clock',
      };
    case ARCHIVED_STATUS:
      return {
        label: POST_STATUS_META?.[ARCHIVED_STATUS]?.label || 'مؤرشف',
        pillClass: '',
        icon: 'archive',
      };
    default:
      return {
        label: POST_STATUS_META?.[POST_STATUSES.DRAFT]?.label || 'مسودة',
        pillClass: '',
        icon: 'file-edit',
      };
  }
}

function buildAuthorInitials(name = '') {
  const clean = String(name || '').trim();
  if (!clean) return 'ح';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`;
  return clean.slice(0, 2);
}

function buildPublicPostUrl(post) {
  const base = String(
    getState().settings?.domains?.publicOrigin ||
      ORG_INFO.publicOrigin ||
      'https://hujariyapress.rawi-ye.com'
  ).replace(/\/+$/, '');
  const slugPart = post.slug ? encodeURIComponent(post.slug) : encodeURIComponent(post.id);
  return `${base}/#/post/${slugPart}`;
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة المنشورات وغرفة المراجعة واستوديو المنشور
// =============================================================================

export async function renderPostsView(container, params = {}) {
  if (!container) return () => {};
  ensurePostsStylesheet();

  let disposed = false;
  let isLoading = true;
  let loadError = '';
  let allPosts = [];
  let favoriteIds = new Set(getFavoritePostIds());

  // حالة الفلاتر والبحث الذكي
  const initialTab = String(params?.tab || '').trim().toLowerCase();
  const validTabs = new Set([
    'all',
    POST_STATUSES.REVIEW,
    POST_STATUSES.PUBLISHED,
    POST_STATUSES.DRAFT,
    POST_STATUSES.SCHEDULED,
    'favorites',
    ARCHIVED_STATUS,
  ]);
  let activeTab = validTabs.has(initialTab) ? initialTab : 'all';
  let activeSectionId = 'all';
  let searchQuery = '';
  let onlyBreaking = false;
  let onlyPinned = false;
  let onlyFeatured = false;

  // حالة «استوديو المنشور المستقل»
  let selectedPostId = String(params?.postId || params?.id || '').trim();
  let savedListScrollY = 0;
  let busyActionKey = '';
  let currentMode = ''; // 'list' | 'studio'

  const state = getState();
  const canReview = canCurrentUserReviewPosts(state);
  const canPublishDirect = canCurrentUserPublishDirectly(state);
  const canToggleBreaking = canCurrentUserToggleBreaking(state);
  const canPinOrFeature = canCurrentUserPinOrFeature(state);
  const sections =
    Array.isArray(state.settings?.sections) && state.settings.sections.length > 0
      ? state.settings.sections
      : DEFAULT_SECTIONS;

  // فهرس البحث الذكي الخوارزمي للمنشورات
  const searchIndex = createSmartSearchIndex([], {
    fields: [
      { key: 'title', weight: 3.8 },
      { key: 'tags', weight: 2.8 },
      { key: 'sectionName', weight: 2.2 },
      { key: 'governorateName', weight: 2.0 },
      { key: 'sourceLabel', weight: 1.8 },
      { key: 'publicAuthorName', weight: 1.6 },
      { key: 'authorName', weight: 1.6 },
      { key: 'excerpt', weight: 1.3 },
      { key: 'body', weight: 0.9 },
    ],
    pinnedKey: 'isPinned',
  });

  // ===========================================================================
  // 3. حساب الإحصاءات وتصفية القائمة بالبحث الذكي
  // ===========================================================================

  const computeCounts = () => {
    const counts = {
      all: allPosts.length,
      review: 0,
      published: 0,
      draft: 0,
      scheduled: 0,
      archived: 0,
      favorites: 0,
      returned: 0,
    };

    for (const p of allPosts) {
      if (p.status === POST_STATUSES.REVIEW) counts.review += 1;
      else if (p.status === POST_STATUSES.PUBLISHED) counts.published += 1;
      else if (p.status === POST_STATUSES.SCHEDULED) counts.scheduled += 1;
      else if (p.status === ARCHIVED_STATUS) counts.archived += 1;
      else counts.draft += 1;

      if (p.isReturnedForRevision) counts.returned += 1;
      if (favoriteIds.has(p.id)) counts.favorites += 1;
    }

    return counts;
  };

  const getFilteredPosts = () => {
    const baseList = searchQuery.trim()
      ? searchIndex.search(searchQuery)
      : allPosts;

    return baseList.filter((post) => {
      if (activeTab === 'favorites') {
        if (!favoriteIds.has(post.id)) return false;
      } else if (activeTab !== 'all') {
        if (post.status !== activeTab) return false;
      }

      if (activeSectionId !== 'all' && post.sectionId !== activeSectionId) {
        return false;
      }
      if (onlyBreaking && !post.isBreaking) return false;
      if (onlyPinned && !post.isPinned) return false;
      if (onlyFeatured && !post.isFeatured) return false;

      return true;
    });
  };

  const getSelectedPost = () =>
    selectedPostId ? allPosts.find((p) => p.id === selectedPostId) || null : null;

  // ===========================================================================
  // 4. الشريط السفلي المتكيّف داخل «استوديو المنشور المستقل»
  // ===========================================================================

  const syncDockForPostStudio = (post) => {
    if (!post || disposed) {
      clearAdaptiveDock(DOCK_ID);
      return;
    }

    const canEdit = canCurrentUserEditPost(post);
    const isBusy = Boolean(busyActionKey);
    const isReviewable = canReview && post.status === POST_STATUSES.REVIEW;
    const isFav = favoriteIds.has(post.id);

    const middleItems = [
      {
        id: 'fav',
        icon: 'bookmark',
        title: isFav ? 'إزالة من المفضلة' : 'حفظ في المفضلة',
        iconOnly: true,
        active: isFav,
        variant: isFav ? 'soft' : 'ghost',
      },
    ];

    if (canPinOrFeature) {
      middleItems.push({
        id: 'pin',
        icon: 'pin',
        title: post.isPinned ? 'إلغاء التثبيت' : 'تثبيت المنشور',
        iconOnly: true,
        active: post.isPinned,
        variant: post.isPinned ? 'soft' : 'ghost',
        disabled: isBusy,
      });
    }

    if (canEdit) {
      middleItems.push({
        id: 'edit',
        icon: 'pen-line',
        title: 'تعديل في الدفتر الأبيض',
        label: isReviewable ? '' : 'تعديل',
        iconOnly: isReviewable,
        variant: 'soft',
      });
    }

    if (isReviewable) {
      middleItems.push({
        id: 'return',
        icon: 'rotate-ccw',
        title: 'إعادة بملاحظة للمحرر',
        iconOnly: true,
        variant: 'ghost',
        disabled: isBusy,
      });
    }

    const pinnedEnd = [];
    if (isReviewable) {
      pinnedEnd.push({
        id: 'approve',
        label: 'اعتماد ونشر',
        icon: 'check-circle-2',
        variant: 'primary',
        disabled: isBusy,
      });
    } else if (canReview && post.status === POST_STATUSES.DRAFT) {
      pinnedEnd.push({
        id: 'approve',
        label: 'نشر مباشر',
        icon: 'send',
        variant: 'primary',
        disabled: isBusy,
      });
    } else if (canEdit) {
      pinnedEnd.push({
        id: 'edit',
        label: 'تحرير بالدفتر',
        icon: 'pen-tool',
        variant: 'primary',
      });
    }

    setAdaptiveDock({
      id: DOCK_ID,
      layout: 'scroll',
      crimsonTint: true,
      pinnedStart: [
        {
          id: 'back',
          label: 'رجوع',
          icon: 'arrow-right',
          variant: 'ghost',
        },
      ],
      items: middleItems,
      pinnedEnd,
      onAction: async (actionId, btn) => {
        const latest = getSelectedPost();
        if (!latest) return;
        if (actionId === 'back') {
          closePostStudio();
        } else if (actionId === 'edit') {
          await navigateTo('notebook', { postId: latest.id });
        } else if (actionId === 'fav') {
          handleToggleFavorite(latest.id);
        } else if (actionId === 'pin') {
          await handleTogglePin(latest, btn);
        } else if (actionId === 'approve') {
          await handleApprovePublish(latest, btn);
        } else if (actionId === 'return') {
          await handleReturnRevision(latest, btn);
        }
      },
    });
  };

  // ===========================================================================
  // 5. بناء بطاقة المنشور الزجاجية المنحنية بأسلوب يوتيوب
  // ===========================================================================

  const buildYoutubeGlassCardHtml = (post) => {
    const visual = getStatusVisual(post);
    const isFav = favoriteIds.has(post.id);
    const timeLabel = formatRelativeTimeAr(
      post.publishedAt || post.updatedAt || post.createdAt
    );

    const cardClasses = [
      'ps-card',
      post.isPinned ? 'is-pinned' : '',
      post.isReturnedForRevision ? 'is-returned' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const scheduledText =
      post.status === POST_STATUSES.SCHEDULED && post.scheduledFor
        ? formatSmartDateTimeAr(post.scheduledFor)
        : '';

    return `
      <article class="${cardClasses}" data-ps-open-post="${escapeAttr(post.id)}" role="button" tabindex="0">
        <div class="ps-card-media-wrap">
          <div class="ps-card-media">
            ${
              post.coverImageUrl
                ? `<img src="${escapeAttr(post.coverImageUrl)}" alt="${escapeAttr(
                    post.title || 'صورة المنشور'
                  )}" loading="lazy">`
                : `
                  <div class="ps-card-media-fallback">
                    ${iconHtml('newspaper', 'hp-icon hp-icon-lg')}
                    <span>${escapeHtml(post.sectionName || 'حجرية برس')}</span>
                  </div>
                `
            }
            <span class="ps-card-media-scrim" aria-hidden="true"></span>

            <div class="ps-media-top-row">
              <div class="ps-media-badges">
                <span class="ps-glass-pill ${visual.pillClass}">
                  ${iconHtml(visual.icon, 'hp-icon hp-icon-sm')}
                  <span>${escapeHtml(visual.label)}</span>
                </span>
                ${
                  post.isBreaking
                    ? `<span class="ps-glass-pill is-breaking">${iconHtml(
                        'zap',
                        'hp-icon hp-icon-sm'
                      )}<span>عاجل</span></span>`
                    : ''
                }
                ${
                  post.isPinned
                    ? `<span class="ps-glass-pill is-pinned">${iconHtml(
                        'pin',
                        'hp-icon hp-icon-sm'
                      )}<span>مثبّت</span></span>`
                    : ''
                }
                ${
                  post.isFeatured
                    ? `<span class="ps-glass-pill is-featured">${iconHtml(
                        'sparkles',
                        'hp-icon hp-icon-sm'
                      )}<span>مميّز</span></span>`
                    : ''
                }
              </div>

              <button
                type="button"
                class="ps-media-fav-btn ${isFav ? 'is-fav' : ''}"
                data-ps-quick-fav="${escapeAttr(post.id)}"
                aria-label="${isFav ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}"
                aria-pressed="${isFav ? 'true' : 'false'}"
              >
                ${iconHtml('bookmark', 'hp-icon hp-icon-sm')}
              </button>
            </div>

            <div class="ps-media-bottom-row">
              <span class="ps-duration-chip">
                ${iconHtml('layers', 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(post.sectionName)}</span>
              </span>
              <span class="ps-duration-chip">
                ${iconHtml('clock', 'hp-icon hp-icon-sm')}
                <span>${post.readingMinutes} د قراءة</span>
              </span>
            </div>
          </div>
        </div>

        <div class="ps-card-body">
          <h3 class="ps-card-title">${escapeHtml(post.title || 'منشور بدون عنوان')}</h3>

          <div class="ps-card-subline">
            <span class="ps-card-author-dot" aria-hidden="true">${escapeHtml(
              buildAuthorInitials(post.publicAuthorName)
            )}</span>
            <span>${escapeHtml(post.publicAuthorName)}</span>
            ${
              canReview && post.authorName && post.authorName !== post.publicAuthorName
                ? `<span style="opacity:0.75;">(الكاتب: ${escapeHtml(post.authorName)})</span>`
                : ''
            }
            ${post.governorateName ? `<span>• ${escapeHtml(post.governorateName)}</span>` : ''}
            ${timeLabel ? `<span>• ${escapeHtml(timeLabel)}</span>` : ''}
          </div>

          ${
            scheduledText
              ? `
                <div class="ps-note-inline">
                  ${iconHtml('calendar-clock', 'hp-icon hp-icon-sm')}
                  <span>موعد النشر: ${escapeHtml(scheduledText)}</span>
                </div>
              `
              : ''
          }

          ${
            post.reviewNote
              ? `
                <div class="ps-note-inline ${post.isReturnedForRevision ? 'is-returned' : ''}">
                  ${iconHtml(
                    post.isReturnedForRevision ? 'alert-circle' : 'message-square-text',
                    'hp-icon hp-icon-sm'
                  )}
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
                    post.reviewNote
                  )}</span>
                </div>
              `
              : ''
          }
        </div>

        <div class="ps-card-stats-bar">
          <div class="ps-card-metrics">
            <span class="ps-metric-item" title="المشاهدات">
              ${iconHtml('eye', 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(formatCompactCount(post.viewsCount))}</span>
            </span>
            <span class="ps-metric-item" title="عدد الكلمات">
              ${iconHtml('file-text', 'hp-icon hp-icon-sm')}
              <span>${post.wordCount} كلمة</span>
            </span>
            <span class="ps-metric-item" title="المشاركات">
              ${iconHtml('share-2', 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(formatCompactCount(post.sharesCount))}</span>
            </span>
          </div>

          <span class="ps-open-studio-hint">
            <span>فتح الاستوديو</span>
            ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
          </span>
        </div>
      </article>
    `;
  };

  // ===========================================================================
  // 6. رسم قائمة المنشورات (بدون فقدان تركيز حقل البحث أثناء الكتابة)
  // ===========================================================================

  const renderListBodyOnly = () => {
    const listHost = container.querySelector('[data-ps-list-host]');
    const statsHost = container.querySelector('[data-ps-stats-host]');
    const tabsHost = container.querySelector('[data-ps-tabs-host]');
    const clearBtn = container.querySelector('[data-ps-action="clear-search"]');
    if (!listHost) return;

    if (clearBtn instanceof HTMLElement) {
      clearBtn.hidden = !searchQuery;
    }

    const counts = computeCounts();

    if (statsHost) {
      statsHost.innerHTML = `
        <button type="button" class="ps-stat-box ${counts.review > 0 ? 'is-alert' : ''}" data-ps-tab="${
        POST_STATUSES.REVIEW
      }">
          <span class="ps-stat-num">${counts.review}</span>
          <span class="ps-stat-label">غرفة المراجعة</span>
        </button>
        <button type="button" class="ps-stat-box" data-ps-tab="${POST_STATUSES.PUBLISHED}">
          <span class="ps-stat-num">${counts.published}</span>
          <span class="ps-stat-label">منشور</span>
        </button>
        <button type="button" class="ps-stat-box" data-ps-tab="${POST_STATUSES.SCHEDULED}">
          <span class="ps-stat-num">${counts.scheduled}</span>
          <span class="ps-stat-label">مجدول</span>
        </button>
        <button type="button" class="ps-stat-box" data-ps-tab="${POST_STATUSES.DRAFT}">
          <span class="ps-stat-num">${counts.draft}</span>
          <span class="ps-stat-label">مسودات</span>
        </button>
      `;
    }

    if (tabsHost) {
      const tabDefs = [
        { id: 'all', label: 'الكل', count: counts.all },
        { id: POST_STATUSES.REVIEW, label: 'غرفة المراجعة', count: counts.review },
        { id: POST_STATUSES.PUBLISHED, label: 'المنشور', count: counts.published },
        { id: POST_STATUSES.DRAFT, label: 'المسودات', count: counts.draft },
        { id: POST_STATUSES.SCHEDULED, label: 'المجدول', count: counts.scheduled },
        { id: 'favorites', label: 'المفضلة', count: counts.favorites },
        { id: ARCHIVED_STATUS, label: 'الأرشيف', count: counts.archived },
      ];

      tabsHost.innerHTML = tabDefs
        .map(
          (t) => `
            <button
              type="button"
              role="tab"
              class="ps-tab ${activeTab === t.id ? 'is-active' : ''}"
              data-ps-tab="${escapeAttr(t.id)}"
              aria-selected="${activeTab === t.id ? 'true' : 'false'}"
            >
              <span>${escapeHtml(t.label)}</span>
              <span class="ps-tab-count">${t.count}</span>
            </button>
          `
        )
        .join('');
    }

    if (isLoading) {
      listHost.innerHTML = `
        <div class="ps-list">
          <div class="ps-skeleton"></div>
          <div class="ps-skeleton"></div>
        </div>
      `;
      return;
    }

    if (loadError) {
      listHost.innerHTML = `
        <div class="ps-empty">
          <span class="ps-empty-icon">${iconHtml('wifi-off', 'hp-icon hp-icon-lg')}</span>
          <h3>تعذّر تحميل المنشورات</h3>
          <p>${escapeHtml(loadError)}</p>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    const filtered = getFilteredPosts();
    if (filtered.length === 0) {
      const hasFilters = Boolean(
        searchQuery.trim() ||
          activeSectionId !== 'all' ||
          onlyBreaking ||
          onlyPinned ||
          onlyFeatured ||
          activeTab !== 'all'
      );

      listHost.innerHTML = `
        <div class="ps-empty">
          <span class="ps-empty-icon">${iconHtml(
            hasFilters ? 'search-x' : 'newspaper',
            'hp-icon hp-icon-lg'
          )}</span>
          <h3>${
            hasFilters
              ? 'لا توجد منشورات مطابقة للتصفية الحالية'
              : 'لا توجد منشورات محفوظة بعد'
          }</h3>
          <p>${
            hasFilters
              ? 'جرّب تغيير كلمات البحث أو إلغاء الفلاتر لعرض جميع المواد.'
              : 'اضغط على زر كتابة خبر جديد لفتح الدفتر الأبيض والبدء فوراً.'
          }</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${
              hasFilters
                ? `<button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-ps-action="reset-filters">${iconHtml(
                    'rotate-ccw',
                    'hp-icon hp-icon-sm'
                  )}<span>عرض الكل</span></button>`
                : ''
            }
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-ps-action="new-post">
              ${iconHtml('pen-tool', 'hp-icon hp-icon-sm')}
              <span>كتابة خبر جديد</span>
            </button>
          </div>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    listHost.innerHTML = `<div class="ps-list">${filtered
      .map(buildYoutubeGlassCardHtml)
      .join('')}</div>`;
    renderIcons(listHost);
  };

  const renderListShell = () => {
    currentMode = 'list';
    clearAdaptiveDock(DOCK_ID);

    const sectionOptions = sections
      .map(
        (sec) =>
          `<option value="${escapeAttr(sec.id)}" ${
            activeSectionId === sec.id ? 'selected' : ''
          }>${escapeHtml(sec.name)}</option>`
      )
      .join('');

    container.innerHTML = `
      <div class="ps-page">
        <section class="ps-hero">
          <div class="ps-hero-top">
            <div class="ps-hero-title-wrap">
              <h1 class="ps-hero-title">
                ${iconHtml('newspaper', 'hp-icon')}
                <span>${canReview ? 'المنشورات وغرفة المراجعة' : 'منشوراتي ومسوداتي'}</span>
              </h1>
              <p class="ps-hero-sub">
                ${
                  canReview
                    ? 'اضغط على أي بطاقة لفتح الاستوديو الخاص بالمنشور بكامل إحصاءاته وأدوات الاعتماد والتثبيت.'
                    : 'جميع موادك الخاصة معزولة بأمان؛ اضغط على أي بطاقة لفتح تفاصيلها وتعديلها.'
                }
              </p>
            </div>
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-ps-action="new-post">
              ${iconHtml('plus', 'hp-icon hp-icon-sm')}
              <span>خبر جديد</span>
            </button>
          </div>

          <div class="ps-stats-strip" data-ps-stats-host></div>
        </section>

        <section class="ps-controls">
          <div class="ps-search-row">
            <div class="ps-search-wrap">
              <span class="ps-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
              <input
                id="ps-search"
                type="search"
                class="ps-search-input"
                value="${escapeAttr(searchQuery)}"
                placeholder="بحث ذكي بالعنوان، القسم، المحافظة، الوسم أو الكاتب..."
                autocomplete="off"
              >
              <button
                type="button"
                class="ps-search-clear"
                data-ps-action="clear-search"
                aria-label="مسح البحث"
                ${searchQuery ? '' : 'hidden'}
              >
                ${iconHtml('x', 'hp-icon hp-icon-sm')}
              </button>
            </div>
          </div>

          <div class="ps-filter-row">
            <select id="ps-section-filter" class="ps-section-select" aria-label="تصفية حسب القسم">
              <option value="all" ${activeSectionId === 'all' ? 'selected' : ''}>جميع الأقسام</option>
              ${sectionOptions}
            </select>

            <button
              type="button"
              class="ps-toggle-chip ${onlyBreaking ? 'is-active' : ''}"
              data-ps-toggle-filter="breaking"
              aria-pressed="${onlyBreaking ? 'true' : 'false'}"
            >
              ${iconHtml('zap', 'hp-icon hp-icon-sm')}
              <span>عاجل</span>
            </button>

            <button
              type="button"
              class="ps-toggle-chip ${onlyPinned ? 'is-active' : ''}"
              data-ps-toggle-filter="pinned"
              aria-pressed="${onlyPinned ? 'true' : 'false'}"
            >
              ${iconHtml('pin', 'hp-icon hp-icon-sm')}
              <span>مثبّت</span>
            </button>

            <button
              type="button"
              class="ps-toggle-chip ${onlyFeatured ? 'is-active' : ''}"
              data-ps-toggle-filter="featured"
              aria-pressed="${onlyFeatured ? 'true' : 'false'}"
            >
              ${iconHtml('sparkles', 'hp-icon hp-icon-sm')}
              <span>مميّز</span>
            </button>
          </div>

          <div class="ps-tabs" role="tablist" data-ps-tabs-host></div>
        </section>

        <div data-ps-list-host></div>
      </div>
    `;

    renderIcons(container);
    renderListBodyOnly();
  };

  // ===========================================================================
  // 7. رسم «استوديو المنشور المستقل» بكامل الإحصاءات والأدوات والمقال
  // ===========================================================================

  const renderPostStudio = (post) => {
    currentMode = 'studio';

    if (!post) {
      if (isLoading) {
        container.innerHTML = `
          <div class="ps-studio">
            <div class="ps-skeleton"></div>
            <div class="ps-skeleton"></div>
          </div>
        `;
        return;
      }
      selectedPostId = '';
      renderListShell();
      return;
    }

    const visual = getStatusVisual(post);
    const isFav = favoriteIds.has(post.id);
    const canEdit = canCurrentUserEditPost(post);
    const canDelete = canCurrentUserDeletePost(post);
    const canSchedule = canReview || canPublishDirect;
    const isBusy = Boolean(busyActionKey);
    const articleHtml = post.bodyHtml || renderBodyToSafeHtml(post.body);

    const publishedLabel = post.publishedAt
      ? formatSmartDateTimeAr(post.publishedAt)
      : post.updatedAt
      ? formatSmartDateTimeAr(post.updatedAt)
      : '';

    const scheduledLabel =
      post.status === POST_STATUSES.SCHEDULED && post.scheduledFor
        ? formatSmartDateTimeAr(post.scheduledFor)
        : '';

    const authorPrivacyText =
      post.authorVisibility === AUTHOR_VISIBILITY.PERSONAL
        ? `يظهر بالاسم الشخصي: ${post.publicAuthorName}`
        : `الاسم العام: ${post.publicAuthorName}`;

    container.innerHTML = `
      <div class="ps-studio">
        <div class="ps-studio-topbar">
          <button type="button" class="ps-studio-back-btn" data-ps-studio-action="back">
            ${iconHtml('arrow-right', 'hp-icon hp-icon-sm')}
            <span>العودة للمنشورات</span>
          </button>

          <div class="ps-studio-top-flags">
            <span class="ps-glass-pill ${visual.pillClass}">
              ${iconHtml(visual.icon, 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(visual.label)}</span>
            </span>
            ${
              post.isBreaking
                ? `<span class="ps-glass-pill is-breaking">${iconHtml(
                    'zap',
                    'hp-icon hp-icon-sm'
                  )}<span>عاجل</span></span>`
                : ''
            }
            ${
              post.isPinned
                ? `<span class="ps-glass-pill is-pinned">${iconHtml(
                    'pin',
                    'hp-icon hp-icon-sm'
                  )}<span>مثبّت</span></span>`
                : ''
            }
            ${
              post.isFeatured
                ? `<span class="ps-glass-pill is-featured">${iconHtml(
                    'sparkles',
                    'hp-icon hp-icon-sm'
                  )}<span>مميّز</span></span>`
                : ''
            }
          </div>
        </div>

        <section class="ps-studio-hero">
          <div class="ps-studio-cover-box">
            ${
              post.coverImageUrl
                ? `<img src="${escapeAttr(post.coverImageUrl)}" alt="${escapeAttr(
                    post.title || 'صورة المنشور'
                  )}">`
                : `
                  <div class="ps-card-media-fallback">
                    ${iconHtml('newspaper', 'hp-icon hp-icon-lg')}
                    <span>لا توجد صورة بارزة مرفقة بعد</span>
                  </div>
                `
            }
          </div>
          ${
            post.coverImageCaption
              ? `<div class="ps-studio-cover-cap">${escapeHtml(post.coverImageCaption)}</div>`
              : ''
          }

          <div class="ps-studio-head-content">
            <h1 class="ps-studio-title">${escapeHtml(post.title || 'منشور بدون عنوان')}</h1>

            <div class="ps-studio-meta-chips">
              <span class="ps-meta-chip">
                ${iconHtml('layers', 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(post.sectionName)}${
      post.subcategory ? ` / ${escapeHtml(post.subcategory)}` : ''
    }</span>
              </span>
              ${
                post.governorateName
                  ? `<span class="ps-meta-chip">${iconHtml(
                      'map-pin',
                      'hp-icon hp-icon-sm'
                    )}<span>${escapeHtml(post.governorateName)}</span></span>`
                  : ''
              }
              <span class="ps-meta-chip">
                ${iconHtml(
                  post.authorVisibility === AUTHOR_VISIBILITY.PERSONAL ? 'user-check' : 'shield',
                  'hp-icon hp-icon-sm'
                )}
                <span>${escapeHtml(authorPrivacyText)}</span>
              </span>
              ${
                canReview && post.authorName && post.authorName !== post.publicAuthorName
                  ? `<span class="ps-meta-chip">${iconHtml(
                      'user',
                      'hp-icon hp-icon-sm'
                    )}<span>المحرر: ${escapeHtml(post.authorName)}</span></span>`
                  : ''
              }
              ${
                post.sourceLabel
                  ? `<span class="ps-meta-chip">${iconHtml(
                      'radio',
                      'hp-icon hp-icon-sm'
                    )}<span>${escapeHtml(post.sourceLabel)}</span></span>`
                  : ''
              }
              ${
                publishedLabel
                  ? `<span class="ps-meta-chip">${iconHtml(
                      'calendar',
                      'hp-icon hp-icon-sm'
                    )}<span>${escapeHtml(publishedLabel)}</span></span>`
                  : ''
              }
            </div>

            ${
              scheduledLabel
                ? `
                  <div class="ps-note-box">
                    ${iconHtml('calendar-clock', 'hp-icon hp-icon-sm')}
                    <div><strong>مجدول للنشر التلقائي:</strong> ${escapeHtml(scheduledLabel)}</div>
                  </div>
                `
                : ''
            }

            ${
              post.reviewNote
                ? `
                  <div class="ps-note-box ${post.isReturnedForRevision ? 'is-returned' : ''}">
                    ${iconHtml(
                      post.isReturnedForRevision ? 'alert-triangle' : 'message-square-text',
                      'hp-icon hp-icon-sm'
                    )}
                    <div>
                      <strong>${
                        post.isReturnedForRevision
                          ? 'ملاحظة إعادة التعديل من غرفة المراجعة:'
                          : 'ملاحظة تحريرية:'
                      }</strong>
                      <div>${escapeHtml(post.reviewNote)}</div>
                      ${
                        post.reviewedByName
                          ? `<div style="font-size:0.74rem;opacity:0.8;margin-top:3px;">بواسطة: ${escapeHtml(
                              post.reviewedByName
                            )}</div>`
                          : ''
                      }
                    </div>
                  </div>
                `
                : ''
            }
          </div>
        </section>

        <section class="ps-studio-card">
          <h2 class="ps-studio-section-title">
            ${iconHtml('bar-chart-3', 'hp-icon hp-icon-sm')}
            <span>إحصاءات المنشور</span>
          </h2>
          <div class="ps-kpi-grid">
            <div class="ps-kpi-tile">
              <span class="ps-kpi-icon">${iconHtml('eye', 'hp-icon hp-icon-sm')}</span>
              <span class="ps-kpi-value">${escapeHtml(formatCompactCount(post.viewsCount))}</span>
              <span class="ps-kpi-label">المشاهدات</span>
            </div>
            <div class="ps-kpi-tile">
              <span class="ps-kpi-icon">${iconHtml('share-2', 'hp-icon hp-icon-sm')}</span>
              <span class="ps-kpi-value">${escapeHtml(formatCompactCount(post.sharesCount))}</span>
              <span class="ps-kpi-label">المشاركات</span>
            </div>
            <div class="ps-kpi-tile">
              <span class="ps-kpi-icon">${iconHtml('file-text', 'hp-icon hp-icon-sm')}</span>
              <span class="ps-kpi-value">${post.wordCount}</span>
              <span class="ps-kpi-label">كلمة</span>
            </div>
            <div class="ps-kpi-tile">
              <span class="ps-kpi-icon">${iconHtml('clock', 'hp-icon hp-icon-sm')}</span>
              <span class="ps-kpi-value">${post.readingMinutes} د</span>
              <span class="ps-kpi-label">وقت القراءة</span>
            </div>
          </div>
        </section>

        <section class="ps-studio-card">
          <h2 class="ps-studio-section-title">
            ${iconHtml('sliders-horizontal', 'hp-icon hp-icon-sm')}
            <span>أدوات التحكم وغرفة المراجعة</span>
          </h2>

          <div class="ps-tools-grid">
            ${
              canReview && post.status !== POST_STATUSES.PUBLISHED
                ? `
                  <button type="button" class="ps-tool-tile is-approve" data-ps-studio-action="approve" ${
                    isBusy ? 'disabled' : ''
                  }>
                    ${iconHtml('check-circle-2', 'hp-icon')}
                    <span>اعتماد ونشر</span>
                  </button>
                `
                : ''
            }

            ${
              canReview && post.status === POST_STATUSES.REVIEW
                ? `
                  <button type="button" class="ps-tool-tile is-warn" data-ps-studio-action="return" ${
                    isBusy ? 'disabled' : ''
                  }>
                    ${iconHtml('rotate-ccw', 'hp-icon')}
                    <span>إعادة بملاحظة</span>
                  </button>
                `
                : ''
            }

            ${
              canEdit
                ? `
                  <button type="button" class="ps-tool-tile is-primary" data-ps-studio-action="edit">
                    ${iconHtml('pen-tool', 'hp-icon')}
                    <span>تعديل بالدفتر</span>
                  </button>
                `
                : ''
            }

            ${
              canSchedule
                ? `
                  <button type="button" class="ps-tool-tile ${
                    post.status === POST_STATUSES.SCHEDULED ? 'is-on' : ''
                  }" data-ps-studio-action="schedule" ${isBusy ? 'disabled' : ''}>
                    ${iconHtml('calendar-clock', 'hp-icon')}
                    <span>${
                      post.status === POST_STATUSES.SCHEDULED ? 'تعديل الجدولة' : 'جدولة بالتقويم'
                    }</span>
                  </button>
                `
                : ''
            }

            ${
              canPinOrFeature
                ? `
                  <button type="button" class="ps-tool-tile ${
                    post.isPinned ? 'is-on' : ''
                  }" data-ps-studio-action="pin" ${isBusy ? 'disabled' : ''}>
                    ${iconHtml('pin', 'hp-icon')}
                    <span>${post.isPinned ? 'مثبّت (إلغاء)' : 'تثبيت الخبر'}</span>
                  </button>

                  <button type="button" class="ps-tool-tile ${
                    post.isFeatured ? 'is-on' : ''
                  }" data-ps-studio-action="feature" ${isBusy ? 'disabled' : ''}>
                    ${iconHtml('sparkles', 'hp-icon')}
                    <span>${post.isFeatured ? 'مميّز (إلغاء)' : 'تمييز الخبر'}</span>
                  </button>
                `
                : ''
            }

            ${
              canToggleBreaking
                ? `
                  <button type="button" class="ps-tool-tile ${
                    post.isBreaking ? 'is-on' : ''
                  }" data-ps-studio-action="breaking" ${isBusy ? 'disabled' : ''}>
                    ${iconHtml('zap', 'hp-icon')}
                    <span>${post.isBreaking ? 'عاجل (إيقاف)' : 'تفعيل عاجل'}</span>
                  </button>
                `
                : ''
            }

            <button type="button" class="ps-tool-tile ${
              isFav ? 'is-on' : ''
            }" data-ps-studio-action="fav">
              ${iconHtml('bookmark', 'hp-icon')}
              <span>${isFav ? 'في المفضلة' : 'إضافة للمفضلة'}</span>
            </button>

            <button type="button" class="ps-tool-tile" data-ps-studio-action="copy-link">
              ${iconHtml('link', 'hp-icon')}
              <span>نسخ الرابط</span>
            </button>

            <button type="button" class="ps-tool-tile" data-ps-studio-action="copy-text">
              ${iconHtml('copy', 'hp-icon')}
              <span>نسخ النص</span>
            </button>

            ${
              canReview && post.status !== ARCHIVED_STATUS
                ? `
                  <button type="button" class="ps-tool-tile" data-ps-studio-action="archive" ${
                    isBusy ? 'disabled' : ''
                  }>
                    ${iconHtml('archive', 'hp-icon')}
                    <span>أرشفة</span>
                  </button>
                `
                : ''
            }

            ${
              canEdit && (post.status === ARCHIVED_STATUS || post.status === POST_STATUSES.SCHEDULED)
                ? `
                  <button type="button" class="ps-tool-tile" data-ps-studio-action="restore" ${
                    isBusy ? 'disabled' : ''
                  }>
                    ${iconHtml('undo-2', 'hp-icon')}
                    <span>إعادة لمسودة</span>
                  </button>
                `
                : ''
            }

            ${
              canDelete
                ? `
                  <button type="button" class="ps-tool-tile is-danger" data-ps-studio-action="delete" ${
                    isBusy ? 'disabled' : ''
                  }>
                    ${iconHtml('trash-2', 'hp-icon')}
                    <span>حذف نهائي</span>
                  </button>
                `
                : ''
            }
          </div>
        </section>

        <section class="ps-studio-card">
          <h2 class="ps-studio-section-title">
            ${iconHtml('book-open', 'hp-icon hp-icon-sm')}
            <span>معاينة متن المنشور</span>
          </h2>

          ${
            post.lead
              ? `<p style="font-weight:800;color:var(--hp-ink-secondary);line-height:1.7;padding:10px 12px;border-radius:14px;background:var(--hp-rose-50);">${escapeHtml(
                  post.lead
                )}</p>`
              : ''
          }

          <article class="ps-studio-article">
            ${
              articleHtml ||
              '<p style="color:var(--hp-ink-muted);">لا يوجد متن مكتوب لهذه المادة بعد.</p>'
            }
          </article>

          ${
            post.tags.length > 0
              ? `
                <div class="ps-studio-tags">
                  ${post.tags
                    .map((tag) => `<span class="ps-tag-chip">#${escapeHtml(tag)}</span>`)
                    .join('')}
                </div>
              `
              : ''
          }
        </section>
      </div>
    `;

    renderIcons(container);
    syncDockForPostStudio(post);
  };

  // ===========================================================================
  // 8. التنقل بين القائمة واستوديو المنشور + تنفيذ الإجراءات التحريرية
  // ===========================================================================

  const openPostStudio = (postId) => {
    const found = allPosts.find((p) => p.id === postId);
    if (!found) return;
    savedListScrollY = window.scrollY || 0;
    selectedPostId = found.id;
    window.scrollTo(0, 0);
    renderPostStudio(found);
  };

  const closePostStudio = () => {
    selectedPostId = '';
    clearAdaptiveDock(DOCK_ID);
    renderListShell();
    window.requestAnimationFrame(() => {
      window.scrollTo(0, savedListScrollY);
    });
  };

  const handleToggleFavorite = (postId) => {
    const isNowFav = toggleFavoritePost(postId);
    favoriteIds = new Set(getFavoritePostIds());
    showToast(isNowFav ? 'تم حفظ المنشور في مفضلتك.' : 'تمت الإزالة من المفضلة.', {
      type: 'info',
      duration: 2200,
    });

    if (currentMode === 'studio' && selectedPostId === postId) {
      renderPostStudio(getSelectedPost());
    } else if (currentMode === 'list') {
      renderListBodyOnly();
    }
  };

  const runGuardedAction = async (key, btn, fn) => {
    if (busyActionKey) return;
    busyActionKey = key;
    if (btn instanceof HTMLButtonElement) {
      setButtonBusy(btn, true);
    }
    try {
      await fn();
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر تنفيذ الإجراء المطلوب.', {
          type: 'error',
          duration: 5000,
        });
      }
    } finally {
      busyActionKey = '';
      if (!disposed && btn instanceof HTMLButtonElement) {
        setButtonBusy(btn, false);
      }
      if (!disposed && currentMode === 'studio') {
        const latest = getSelectedPost();
        if (latest) syncDockForPostStudio(latest);
      }
    }
  };

  const handleApprovePublish = async (post, btn) => {
    const confirmed = await confirmModal({
      title: 'اعتماد ونشر المنشور الآن',
      icon: 'check-circle-2',
      message: `سيتم نشر «${post.title || 'هذا المنشور'}» فوراً باسم «${post.publicAuthorName}». هل تؤكد الاعتماد؟`,
      confirmText: 'اعتماد ونشر الآن',
      cancelText: 'إلغاء',
    });
    if (!confirmed || disposed) return;

    await runGuardedAction('approve', btn, async () => {
      await approveAndPublishPost(post.id);
      if (!disposed) {
        showToast('تم اعتماد المنشور ونشره بنجاح.', { type: 'success' });
      }
    });
  };

  const handleSchedulePost = async (post, btn) => {
    const picked = await openSmartCalendar({
      title: 'جدولة موعد نشر المنشور',
      value: post.scheduledFor || null,
      minDate: new Date(Date.now() + 2 * 60 * 1000),
      includeTime: true,
      allowClear: false,
      confirmText: 'اعتماد الجدولة',
    });
    if (!picked || disposed) return;

    await runGuardedAction('schedule', btn, async () => {
      await approveAndSchedulePost(post.id, picked);
      if (!disposed) {
        showToast(`تمت جدولة المنشور ليُنشر في: ${formatSmartDateTimeAr(picked)}`, {
          type: 'success',
          duration: 4600,
        });
      }
    });
  };

  const handleReturnRevision = async (post, btn) => {
    const note = await promptModal({
      title: 'إعادة المادة للمحرر بملاحظة',
      icon: 'rotate-ccw',
      label: 'اكتب الملاحظة التحريرية المطلوبة للتعديل',
      placeholder: 'مثال: يرجى تدقيق التاريخ وإضافة مصدر رسمي قبل إعادة الإرسال...',
      multiline: true,
      required: true,
      confirmText: 'إعادة للتعديل',
      cancelText: 'إلغاء',
    });
    if (!note || disposed) return;

    await runGuardedAction('return', btn, async () => {
      await returnPostForRevision(post.id, note);
      if (!disposed) {
        showToast('تمت إعادة المادة للمحرر مع إرفاق ملاحظتك التحريرية.', {
          type: 'info',
          duration: 4500,
        });
      }
    });
  };

  const handleTogglePin = async (post, btn) => {
    const next = !post.isPinned;
    await runGuardedAction('pin', btn, async () => {
      await togglePostPinned(post.id, next);
      if (!disposed) {
        showToast(next ? 'تم تثبيت المنشور في الصدارة.' : 'تم إلغاء تثبيت المنشور.', {
          type: 'success',
          duration: 2800,
        });
      }
    });
  };

  const handleToggleFeature = async (post, btn) => {
    const next = !post.isFeatured;
    await runGuardedAction('feature', btn, async () => {
      await togglePostFeatured(post.id, next);
      if (!disposed) {
        showToast(next ? 'تم تمييز المنشور ضمن المختارات.' : 'تم إلغاء تمييز المنشور.', {
          type: 'success',
          duration: 2800,
        });
      }
    });
  };

  const handleToggleBreaking = async (post, btn) => {
    const next = !post.isBreaking;
    await runGuardedAction('breaking', btn, async () => {
      await togglePostBreaking(post.id, next);
      if (!disposed) {
        showToast(next ? 'تم تفعيل وسم «عاجل» للخبر.' : 'تم إيقاف وسم «عاجل».', {
          type: 'success',
          duration: 2800,
        });
      }
    });
  };

  const handleArchivePost = async (post, btn) => {
    const confirmed = await confirmModal({
      title: 'أرشفة المنشور',
      icon: 'archive',
      tone: 'warning',
      message: 'سيُخفى المنشور من الواجهة العامة مع الاحتفاظ به في الأرشيف. هل تريد المتابعة؟',
      confirmText: 'أرشفة الآن',
      cancelText: 'إلغاء',
    });
    if (!confirmed || disposed) return;

    await runGuardedAction('archive', btn, async () => {
      await archivePost(post.id);
      if (!disposed) {
        showToast('تم نقل المنشور إلى الأرشيف.', { type: 'info' });
      }
    });
  };

  const handleRestoreDraft = async (post, btn) => {
    await runGuardedAction('restore', btn, async () => {
      await restorePostToDraft(post.id);
      if (!disposed) {
        showToast('تمت إعادة المنشور إلى المسودات.', { type: 'success' });
      }
    });
  };

  const handleDeletePost = async (post, btn) => {
    const confirmed = await confirmModal({
      title: 'حذف المنشور نهائياً',
      icon: 'trash-2',
      tone: 'danger',
      message: `سيتم حذف «${post.title || 'هذا المنشور'}» نهائياً ولا يمكن التراجع عن ذلك. هل أنت متأكد؟`,
      confirmText: 'حذف نهائي',
      cancelText: 'إلغاء',
    });
    if (!confirmed || disposed) return;

    await runGuardedAction('delete', btn, async () => {
      await deletePostById(post.id, post);
      if (!disposed) {
        showToast('تم حذف المنشور نهائياً.', { type: 'info' });
        closePostStudio();
      }
    });
  };

  // ===========================================================================
  // 9. الرسم المبدئي والاشتراك اللحظي في قاعدة بيانات المنشورات
  // ===========================================================================

  if (selectedPostId) {
    renderPostStudio(null);
  } else {
    renderListShell();
  }

  const unsubscribePosts = subscribeStudioPosts({
    onData: (postsList) => {
      if (disposed) return;
      isLoading = false;
      loadError = '';
      allPosts = postsList;
      searchIndex.updateItems(allPosts);

      if (selectedPostId) {
        const target = getSelectedPost();
        if (target) {
          renderPostStudio(target);
        } else {
          selectedPostId = '';
          renderListShell();
        }
      } else {
        renderListBodyOnly();
      }
    },
    onError: (err) => {
      if (disposed) return;
      isLoading = false;
      loadError = err?.message || 'تحقق من اتصال الإنترنت وصلاحيات القراءة.';
      if (selectedPostId) {
        selectedPostId = '';
        renderListShell();
      } else {
        renderListBodyOnly();
      }
    },
  });

  // ===========================================================================
  // 10. ربط أحداث التفاعل في القائمة واستوديو المنشور
  // ===========================================================================

  const onInput = (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.id === 'ps-search') {
      searchQuery = target.value;
      renderListBodyOnly();
    }
  };

  const onChange = (event) => {
    const target = event.target;
    if (target instanceof HTMLSelectElement && target.id === 'ps-section-filter') {
      activeSectionId = target.value || 'all';
      renderListBodyOnly();
    }
  };

  const onClick = async (event) => {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl) return;

    // 1) زر التفضيل السريع على البطاقة (دون فتح استوديو المنشور)
    const favBtn = targetEl.closest('[data-ps-quick-fav]');
    if (favBtn instanceof HTMLButtonElement) {
      event.stopPropagation();
      const postId = favBtn.getAttribute('data-ps-quick-fav') || '';
      if (postId) handleToggleFavorite(postId);
      return;
    }

    // 2) فتح «استوديو المنشور المستقل» عند الضغط على البطاقة
    const cardEl = targetEl.closest('[data-ps-open-post]');
    if (cardEl instanceof HTMLElement) {
      const postId = cardEl.getAttribute('data-ps-open-post') || '';
      if (postId) openPostStudio(postId);
      return;
    }

    // 3) تبويبات الحالات والمؤشرات
    const tabBtn = targetEl.closest('[data-ps-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const nextTab = tabBtn.getAttribute('data-ps-tab') || 'all';
      if (nextTab !== activeTab) {
        activeTab = nextTab;
        renderListBodyOnly();
      }
      return;
    }

    // 4) رقائق التصفية السريعة (عاجل / مثبّت / مميّز)
    const toggleBtn = targetEl.closest('[data-ps-toggle-filter]');
    if (toggleBtn instanceof HTMLButtonElement) {
      const kind = toggleBtn.getAttribute('data-ps-toggle-filter');
      if (kind === 'breaking') onlyBreaking = !onlyBreaking;
      else if (kind === 'pinned') onlyPinned = !onlyPinned;
      else if (kind === 'featured') onlyFeatured = !onlyFeatured;

      toggleBtn.classList.toggle(
        'is-active',
        (kind === 'breaking' && onlyBreaking) ||
          (kind === 'pinned' && onlyPinned) ||
          (kind === 'featured' && onlyFeatured)
      );
      toggleBtn.setAttribute(
        'aria-pressed',
        toggleBtn.classList.contains('is-active') ? 'true' : 'false'
      );
      renderListBodyOnly();
      return;
    }

    // 5) إجراءات القائمة العامة
    const listActionBtn = targetEl.closest('[data-ps-action]');
    if (listActionBtn instanceof HTMLButtonElement) {
      const action = listActionBtn.getAttribute('data-ps-action');
      if (action === 'new-post') {
        await navigateTo('notebook');
      } else if (action === 'clear-search') {
        searchQuery = '';
        const inp = container.querySelector('#ps-search');
        if (inp instanceof HTMLInputElement) {
          inp.value = '';
          inp.focus();
        }
        renderListBodyOnly();
      } else if (action === 'reset-filters') {
        activeTab = 'all';
        activeSectionId = 'all';
        searchQuery = '';
        onlyBreaking = false;
        onlyPinned = false;
        onlyFeatured = false;
        renderListShell();
      }
      return;
    }

    // 6) إجراءات «استوديو المنشور المستقل»
    const studioBtn = targetEl.closest('[data-ps-studio-action]');
    if (studioBtn instanceof HTMLButtonElement) {
      const action = studioBtn.getAttribute('data-ps-studio-action');
      const post = getSelectedPost();

      if (action === 'back') {
        closePostStudio();
        return;
      }
      if (!post) return;

      if (action === 'edit') {
        await navigateTo('notebook', { postId: post.id });
      } else if (action === 'approve') {
        await handleApprovePublish(post, studioBtn);
      } else if (action === 'schedule') {
        await handleSchedulePost(post, studioBtn);
      } else if (action === 'return') {
        await handleReturnRevision(post, studioBtn);
      } else if (action === 'pin') {
        await handleTogglePin(post, studioBtn);
      } else if (action === 'feature') {
        await handleToggleFeature(post, studioBtn);
      } else if (action === 'breaking') {
        await handleToggleBreaking(post, studioBtn);
      } else if (action === 'fav') {
        handleToggleFavorite(post.id);
      } else if (action === 'copy-link') {
        await copyToClipboard(buildPublicPostUrl(post), 'تم نسخ رابط المنشور.');
      } else if (action === 'copy-text') {
        const plain = `${post.title}\n\n${post.lead ? `${post.lead}\n\n` : ''}${post.body}`;
        await copyToClipboard(plain.trim(), 'تم نسخ نص المنشور بالكامل.');
      } else if (action === 'archive') {
        await handleArchivePost(post, studioBtn);
      } else if (action === 'restore') {
        await handleRestoreDraft(post, studioBtn);
      } else if (action === 'delete') {
        await handleDeletePost(post, studioBtn);
      }
    }
  };

  const onKeydown = (event) => {
    if (event.key === 'Escape' && currentMode === 'studio') {
      const hasModal = Boolean(
        document.querySelector('#modal-root .hp-modal-backdrop, .hp-cal-backdrop')
      );
      if (!hasModal) {
        event.preventDefault();
        closePostStudio();
      }
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      const targetEl = event.target instanceof HTMLElement ? event.target : null;
      if (targetEl && targetEl.hasAttribute('data-ps-open-post')) {
        event.preventDefault();
        const postId = targetEl.getAttribute('data-ps-open-post') || '';
        if (postId) openPostStudio(postId);
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);
  container.addEventListener('keydown', onKeydown);
  document.addEventListener('keydown', onKeydown);

  return () => {
    disposed = true;
    if (typeof unsubscribePosts === 'function') {
      unsubscribePosts();
    }
    clearAdaptiveDock(DOCK_ID);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
    container.removeEventListener('keydown', onKeydown);
    document.removeEventListener('keydown', onKeydown);
  };
}

export default renderPostsView;

// === END OF js/views/posts/posts.js ===
