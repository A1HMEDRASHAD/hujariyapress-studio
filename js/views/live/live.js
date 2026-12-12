// =============================================================================
// شاشة «التغطيات الحية» + «غرفة البث التحريري المباشر» — استوديو حجرية برس
// بطاقات زجاجية بنبض مباشر + محرّر بث سريع لا يفقد التركيز + خط زمني لحظي
// سرية الكاتب افتراضياً («حجرية برس») + رفع صور ميدانية لـ R2 + ربط المقالات
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import {
  AUTHOR_VISIBILITY,
  DEFAULT_SECTIONS,
  ORG_INFO,
  POST_STATUS_META,
  YEMEN_GOVERNORATES,
} from '../../config/constants.js';
import { navigateTo } from '../../core/router.js';
import { createSmartSearchIndex } from '../../core/smart-search.js';
import * as appState from '../../core/state.js';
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
  LIVE_STATUSES,
  LIVE_STATUS_META,
  LIVE_UPDATE_TYPES,
  LIVE_UPDATE_TYPE_META,
  addLiveUpdate,
  canDeleteLiveCoverage,
  canManageLiveCoverage,
  canPostLiveUpdate,
  deleteLiveCoverageById,
  deleteLiveUpdate,
  linkPostToLiveCoverage,
  saveLiveCoverage,
  setLiveCoverageStatus,
  subscribeLiveCoverages,
  subscribeLiveUpdates,
  toggleLiveCoverageFlags,
  unlinkPostFromLiveCoverage,
  updateLiveUpdate,
  uploadCoveragePhotoFile,
} from '../../services/coverage-service.js';
import { subscribeStudioPosts } from '../../services/posts-service.js';
import { clearAdaptiveDock, setAdaptiveDock } from '../../shell/dock.js';

const DOCK_ID = 'live-studio';

// =============================================================================
// 1. تحميل التنسيقات والأدوات المساعدة
// =============================================================================

function ensureCoverageStylesheet() {
  if (document.getElementById('hp-coverage-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-coverage-css';
  link.rel = 'stylesheet';
  link.href = './css/coverage.css';
  document.head.appendChild(link);
}

function buildPublicLiveUrl(coverage) {
  const base = String(
    appState.getState().settings?.domains?.publicOrigin ||
      ORG_INFO.publicOrigin ||
      'https://hujariyapress.rawi-ye.com'
  ).replace(/\/+$/, '');
  const slugPart = coverage.slug ? encodeURIComponent(coverage.slug) : encodeURIComponent(coverage.id);
  return `${base}/#/live/${slugPart}`;
}

function getLiveStatusMeta(status) {
  return LIVE_STATUS_META[status] || LIVE_STATUS_META.live;
}

function getUpdateTypeMeta(type) {
  return LIVE_UPDATE_TYPE_META[type] || LIVE_UPDATE_TYPE_META.update;
}

function formatClockTimeAr(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return '';
  try {
    return dateObj.toLocaleTimeString('ar-YE', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function createEmptyComposerDraft() {
  return {
    type: LIVE_UPDATE_TYPES.UPDATE,
    title: '',
    body: '',
    sourceLabel: '',
    mediaUrl: '',
    mediaCaption: '',
    isPinned: false,
    authorVisibility: AUTHOR_VISIBILITY.INSTITUTION,
  };
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «التغطيات الحية»
// =============================================================================

export async function renderLiveView(container, params = {}) {
  if (!container) return () => {};
  ensureCoverageStylesheet();

  let disposed = false;
  let isLoading = true;
  let loadError = '';
  let coverages = [];
  let allPosts = [];

  let activeTab = 'all'; // all | live | paused | ended
  let searchQuery = '';
  let selectedCoverageId = String(params?.coverageId || params?.liveId || params?.id || '').trim();
  let mountedStudioId = '';
  let savedScrollY = 0;
  let currentMode = ''; // 'list' | 'studio'
  let busyKey = '';

  // اشتراك التحديثات اللحظية داخل غرفة البث المفتوحة
  let activeUpdates = [];
  let isLoadingUpdates = false;
  let unsubUpdates = null;

  // حالة محرّر البث المباشر (مستقلة حتى لا يُمسح النص عند وصول تحديثات)
  let composerDraft = createEmptyComposerDraft();
  let isUploadingUpdateMedia = false;

  // حالة النوافذ السفلية (إنشاء/تعديل تغطية + منتقي ربط المقالات)
  let activeSheet = ''; // '' | 'form' | 'link-posts'
  let editingCoverageId = '';
  let formDraft = null;
  let isUploadingCover = false;
  let linkSearchQuery = '';

  const state = appState.getState();
  const canManage = canManageLiveCoverage(state);
  const canPost = canPostLiveUpdate(state);
  const canDelete = canDeleteLiveCoverage(state);
  const sections =
    Array.isArray(state.settings?.sections) && state.settings.sections.length > 0
      ? state.settings.sections
      : DEFAULT_SECTIONS;

  const searchIndex = createSmartSearchIndex([], {
    fields: [
      { key: 'title', weight: 3.8 },
      { key: 'latestUpdateText', weight: 2.6 },
      { key: 'tags', weight: 2.4 },
      { key: 'summary', weight: 1.9 },
      { key: 'sectionName', weight: 1.6 },
      { key: 'governorateName', weight: 1.6 },
    ],
    pinnedKey: 'isPinned',
  });

  const getSelectedCoverage = () =>
    selectedCoverageId ? coverages.find((c) => c.id === selectedCoverageId) || null : null;

  const getPostsForCoverage = (coverageId) =>
    allPosts.filter((p) => p.liveCoverageId === coverageId);

  const computeCounts = () => {
    const counts = { all: coverages.length, live: 0, paused: 0, ended: 0 };
    for (const c of coverages) {
      if (c.status === LIVE_STATUSES.LIVE) counts.live += 1;
      else if (c.status === LIVE_STATUSES.PAUSED) counts.paused += 1;
      else counts.ended += 1;
    }
    return counts;
  };

  const getFilteredCoverages = () => {
    const base = searchQuery.trim() ? searchIndex.search(searchQuery) : coverages;
    if (activeTab === 'all') return base;
    return base.filter((c) => c.status === activeTab);
  };

  const detachUpdatesListener = () => {
    if (typeof unsubUpdates === 'function') {
      try {
        unsubUpdates();
      } catch {
        // تجاهل
      }
      unsubUpdates = null;
    }
  };

  const attachUpdatesListener = (coverageId) => {
    detachUpdatesListener();
    activeUpdates = [];
    if (!coverageId) return;

    isLoadingUpdates = true;
    renderTimelineHostOnly();

    unsubUpdates = subscribeLiveUpdates(coverageId, {
      onData: (items) => {
        if (disposed || selectedCoverageId !== coverageId) return;
        isLoadingUpdates = false;
        activeUpdates = items;
        renderTimelineHostOnly();
      },
      onError: () => {
        if (disposed || selectedCoverageId !== coverageId) return;
        isLoadingUpdates = false;
        renderTimelineHostOnly();
      },
    });
  };

  // ===========================================================================
  // 3. الشريط السفلي المتكيّف داخل غرفة البث المباشر
  // ===========================================================================

  const syncDockForStudio = (coverage) => {
    if (!coverage || disposed) {
      clearAdaptiveDock(DOCK_ID);
      return;
    }

    const middleItems = [];
    if (canPost && coverage.status !== LIVE_STATUSES.ENDED) {
      middleItems.push({
        id: 'focus-composer',
        label: 'تحديث جديد',
        icon: 'radio',
        variant: 'soft',
      });
    }
    if (canManage) {
      middleItems.push(
        {
          id: 'link-post',
          icon: 'link-2',
          title: 'ربط مقال بالتغطية',
          iconOnly: true,
          variant: 'ghost',
        },
        {
          id: 'edit',
          icon: 'pen-line',
          title: 'تعديل التغطية',
          iconOnly: true,
          variant: 'ghost',
        }
      );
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
      pinnedEnd: [
        {
          id: 'write-report',
          label: 'تقرير مفصّل',
          icon: 'pen-tool',
          variant: 'primary',
        },
      ],
      onAction: async (actionId) => {
        const latest = getSelectedCoverage();
        if (!latest) return;
        if (actionId === 'back') {
          closeStudio();
        } else if (actionId === 'focus-composer') {
          const box = container.querySelector('#lv-c-body');
          if (box instanceof HTMLTextAreaElement) {
            box.scrollIntoView({ behavior: 'smooth', block: 'center' });
            box.focus();
          }
        } else if (actionId === 'link-post') {
          openLinkPostsSheet();
        } else if (actionId === 'edit') {
          openFormSheet(latest);
        } else if (actionId === 'write-report') {
          await handleWriteReportInCoverage(latest);
        }
      },
    });
  };

  // ===========================================================================
  // 4. رسم قائمة التغطيات الحية (بطاقات زجاجية 16:9 بنبض مباشر)
  // ===========================================================================

  const buildCoverageCardHtml = (cov) => {
    const meta = getLiveStatusMeta(cov.status);
    const isLiveNow = cov.status === LIVE_STATUSES.LIVE;
    const linkedCount = getPostsForCoverage(cov.id).length;
    const timeLabel = formatRelativeTimeAr(cov.latestUpdateAt || cov.updatedAt || cov.createdAt);

    return `
      <article
        class="cv-card ${isLiveNow ? 'is-live-card' : ''} ${cov.isPinned ? 'is-pinned' : ''}"
        data-lv-open="${escapeAttr(cov.id)}"
        role="button"
        tabindex="0"
      >
        <div class="cv-card-media-wrap">
          <div class="cv-card-media">
            ${
              cov.coverImageUrl
                ? `<img src="${escapeAttr(cov.coverImageUrl)}" alt="${escapeAttr(
                    cov.title
                  )}" loading="lazy">`
                : `
                  <div class="cv-card-media-fallback">
                    ${iconHtml('radio', 'hp-icon hp-icon-lg')}
                    <span>تغطية حية — ${escapeHtml(cov.sectionName)}</span>
                  </div>
                `
            }
            <span class="cv-card-scrim" aria-hidden="true"></span>

            <div class="cv-media-top">
              <span class="cv-glass-pill ${meta.pillClass}">
                ${isLiveNow ? '<span class="cv-pulse-dot" aria-hidden="true"></span>' : iconHtml(meta.icon, 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(meta.label)}</span>
              </span>
              ${
                cov.isBreaking
                  ? `<span class="cv-glass-pill is-live">${iconHtml(
                      'zap',
                      'hp-icon hp-icon-sm'
                    )}<span>عاجل</span></span>`
                  : ''
              }
              ${
                cov.isPinned
                  ? `<span class="cv-glass-pill is-pinned">${iconHtml(
                      'pin',
                      'hp-icon hp-icon-sm'
                    )}<span>مثبّت</span></span>`
                  : ''
              }
            </div>

            <div class="cv-media-bottom">
              <span class="cv-media-chip">
                ${iconHtml('layers', 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(cov.sectionName)}</span>
              </span>
              <span class="cv-media-chip">
                ${iconHtml('activity', 'hp-icon hp-icon-sm')}
                <span>${cov.updatesCount} تحديث</span>
              </span>
            </div>
          </div>
        </div>

        <div class="cv-card-body">
          <h3 class="cv-card-title">${escapeHtml(cov.title)}</h3>
          ${
            cov.latestUpdateText
              ? `
                <div class="cv-latest-pulse">
                  <span class="cv-latest-pulse-dot" aria-hidden="true"></span>
                  <span><strong>آخر نبض:</strong> ${escapeHtml(cov.latestUpdateText)}</span>
                </div>
              `
              : cov.summary
              ? `<p class="cv-card-summary">${escapeHtml(cov.summary)}</p>`
              : ''
          }
        </div>

        <div class="cv-card-foot">
          <div class="cv-card-metrics">
            <span class="cv-metric">
              ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
              <span>${linkedCount} تقرير</span>
            </span>
            ${
              cov.governorateName
                ? `<span class="cv-metric">${iconHtml(
                    'map-pin',
                    'hp-icon hp-icon-sm'
                  )}<span>${escapeHtml(cov.governorateName)}</span></span>`
                : ''
            }
            ${
              timeLabel
                ? `<span class="cv-metric">${iconHtml(
                    'clock',
                    'hp-icon hp-icon-sm'
                  )}<span>${escapeHtml(timeLabel)}</span></span>`
                : ''
            }
          </div>

          <span class="cv-open-hint">
            <span>غرفة البث</span>
            ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
          </span>
        </div>
      </article>
    `;
  };

  const renderListBodyOnly = () => {
    const statsHost = container.querySelector('[data-lv-stats-host]');
    const tabsHost = container.querySelector('[data-lv-tabs-host]');
    const listHost = container.querySelector('[data-lv-list-host]');
    const clearBtn = container.querySelector('[data-lv-action="clear-search"]');
    if (!listHost) return;

    if (clearBtn instanceof HTMLElement) clearBtn.hidden = !searchQuery;

    const counts = computeCounts();

    if (statsHost) {
      statsHost.innerHTML = `
        <button type="button" class="cv-stat-box ${counts.live > 0 ? 'is-live-alert' : ''}" data-lv-tab="live">
          <span class="cv-stat-num">${counts.live}</span>
          <span class="cv-stat-label">مباشر الآن</span>
        </button>
        <button type="button" class="cv-stat-box" data-lv-tab="paused">
          <span class="cv-stat-num">${counts.paused}</span>
          <span class="cv-stat-label">متوقفة مؤقتاً</span>
        </button>
        <button type="button" class="cv-stat-box" data-lv-tab="ended">
          <span class="cv-stat-num">${counts.ended}</span>
          <span class="cv-stat-label">منتهية</span>
        </button>
        <button type="button" class="cv-stat-box" data-lv-tab="all">
          <span class="cv-stat-num">${counts.all}</span>
          <span class="cv-stat-label">الإجمالي</span>
        </button>
      `;
    }

    if (tabsHost) {
      const tabs = [
        { id: 'all', label: 'الكل', count: counts.all },
        { id: LIVE_STATUSES.LIVE, label: 'مباشر الآن', count: counts.live },
        { id: LIVE_STATUSES.PAUSED, label: 'متوقفة', count: counts.paused },
        { id: LIVE_STATUSES.ENDED, label: 'منتهية', count: counts.ended },
      ];
      tabsHost.innerHTML = tabs
        .map(
          (t) => `
            <button
              type="button"
              role="tab"
              class="cv-tab ${activeTab === t.id ? 'is-active' : ''}"
              data-lv-tab="${escapeAttr(t.id)}"
              aria-selected="${activeTab === t.id ? 'true' : 'false'}"
            >
              <span>${escapeHtml(t.label)}</span>
              <span class="cv-tab-count">${t.count}</span>
            </button>
          `
        )
        .join('');
    }

    if (isLoading) {
      listHost.innerHTML = `
        <div class="cv-grid">
          <div class="cv-skeleton"></div>
          <div class="cv-skeleton"></div>
        </div>
      `;
      return;
    }

    if (loadError) {
      listHost.innerHTML = `
        <div class="cv-empty">
          <span class="cv-empty-icon">${iconHtml('wifi-off', 'hp-icon hp-icon-lg')}</span>
          <h3>تعذّر تحميل التغطيات الحية</h3>
          <p>${escapeHtml(loadError)}</p>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    const filtered = getFilteredCoverages();
    if (filtered.length === 0) {
      const hasFilter = Boolean(searchQuery.trim() || activeTab !== 'all');
      listHost.innerHTML = `
        <div class="cv-empty">
          <span class="cv-empty-icon">${iconHtml(
            hasFilter ? 'search-x' : 'radio',
            'hp-icon hp-icon-lg'
          )}</span>
          <h3>${hasFilter ? 'لا توجد تغطيات مطابقة للبحث' : 'لا توجد تغطيات حية حالياً'}</h3>
          <p>${
            hasFilter
              ? 'جرّب تغيير كلمات البحث أو عرض جميع التغطيات.'
              : 'افتح أول غرفة تغطية مباشرة لمتابعة الأحداث العاجلة بتحديثات متتابعة لحظة بلحظة.'
          }</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${
              hasFilter
                ? `<button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-lv-action="reset-filters">${iconHtml(
                    'rotate-ccw',
                    'hp-icon hp-icon-sm'
                  )}<span>عرض الكل</span></button>`
                : ''
            }
            ${
              canManage
                ? `<button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-lv-action="create-live">${iconHtml(
                    'radio',
                    'hp-icon hp-icon-sm'
                  )}<span>بدء تغطية حية</span></button>`
                : ''
            }
          </div>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    listHost.innerHTML = `<div class="cv-grid">${filtered.map(buildCoverageCardHtml).join('')}</div>`;
    renderIcons(listHost);
  };

  const renderListShell = () => {
    currentMode = 'list';
    mountedStudioId = '';
    detachUpdatesListener();
    clearAdaptiveDock(DOCK_ID);

    container.innerHTML = `
      <div class="cv-page">
        <section class="cv-hero">
          <div class="cv-hero-top">
            <div class="cv-hero-title-wrap">
              <h1 class="cv-hero-title">
                ${iconHtml('radio', 'hp-icon')}
                <span>التغطيات الحية المباشرة</span>
              </h1>
              <p class="cv-hero-sub">
                غرفة بث تحريري للأحداث الجارية بتحديثات عاجلة متتابعة وصور ميدانية لحظة بلحظة.
              </p>
            </div>
            ${
              canManage
                ? `
                  <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-lv-action="create-live">
                    ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                    <span>تغطية جديدة</span>
                  </button>
                `
                : ''
            }
          </div>
          <div class="cv-stats-strip" data-lv-stats-host></div>
        </section>

        <section class="cv-controls">
          <div class="cv-search-wrap">
            <span class="cv-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
            <input
              id="lv-search"
              type="search"
              class="cv-search-input"
              value="${escapeAttr(searchQuery)}"
              placeholder="بحث ذكي بعنوان التغطية، آخر تحديث، المحافظة أو الوسم..."
              autocomplete="off"
            >
            <button
              type="button"
              class="cv-search-clear"
              data-lv-action="clear-search"
              aria-label="مسح البحث"
              ${searchQuery ? '' : 'hidden'}
            >
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>
          <div class="cv-tabs" role="tablist" data-lv-tabs-host></div>
        </section>

        <div data-lv-list-host></div>
        <div class="cv-sheet-backdrop" data-lv-sheet-backdrop hidden></div>
        <input type="file" id="lv-cover-file" accept="image/*" hidden>
      </div>
    `;

    renderIcons(container);
    renderListBodyOnly();
    renderSheetUI();
  };

  // ===========================================================================
  // 5. غرفة البث المباشر (تحديثات معزولة عن محرّر البث حتى لا يُفقد تركيز الجوال)
  // ===========================================================================

  const renderStudioHeaderAndControls = (cov) => {
    const host = container.querySelector('[data-lv-studio-top-host]');
    if (!host || !cov) return;

    const meta = getLiveStatusMeta(cov.status);
    const isLiveNow = cov.status === LIVE_STATUSES.LIVE;
    const isPaused = cov.status === LIVE_STATUSES.PAUSED;
    const isEnded = cov.status === LIVE_STATUSES.ENDED;
    const isBusy = Boolean(busyKey);

    host.innerHTML = `
      <div class="cv-studio-topbar">
        <button type="button" class="cv-back-btn" data-lv-studio="back">
          ${iconHtml('arrow-right', 'hp-icon hp-icon-sm')}
          <span>التغطيات الحية</span>
        </button>

        <div class="cv-studio-flags">
          <span class="cv-glass-pill ${meta.pillClass}">
            ${isLiveNow ? '<span class="cv-pulse-dot" aria-hidden="true"></span>' : iconHtml(meta.icon, 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(meta.label)}</span>
          </span>
          ${
            cov.isBreaking
              ? `<span class="cv-glass-pill is-live">${iconHtml(
                  'zap',
                  'hp-icon hp-icon-sm'
                )}<span>عاجل</span></span>`
              : ''
          }
          ${
            cov.isPinned
              ? `<span class="cv-glass-pill is-pinned">${iconHtml(
                  'pin',
                  'hp-icon hp-icon-sm'
                )}<span>مثبّت</span></span>`
              : ''
          }
        </div>
      </div>

      <section class="cv-studio-hero">
        <div class="cv-studio-cover">
          ${
            cov.coverImageUrl
              ? `<img src="${escapeAttr(cov.coverImageUrl)}" alt="${escapeAttr(cov.title)}">`
              : `
                <div class="cv-card-media-fallback">
                  ${iconHtml('radio', 'hp-icon hp-icon-lg')}
                  <span>غرفة التغطية المباشرة — ${escapeHtml(cov.sectionName)}</span>
                </div>
              `
          }
        </div>

        <div class="cv-studio-head">
          <h1 class="cv-studio-title">${escapeHtml(cov.title)}</h1>
          ${cov.summary ? `<p class="cv-studio-summary">${escapeHtml(cov.summary)}</p>` : ''}

          <div class="cv-meta-chips">
            <span class="cv-meta-chip">
              ${iconHtml('layers', 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(cov.sectionName)}</span>
            </span>
            ${
              cov.governorateName
                ? `<span class="cv-meta-chip">${iconHtml(
                    'map-pin',
                    'hp-icon hp-icon-sm'
                  )}<span>${escapeHtml(cov.governorateName)}</span></span>`
                : ''
            }
            <span class="cv-meta-chip">
              ${iconHtml('activity', 'hp-icon hp-icon-sm')}
              <span>${Math.max(cov.updatesCount, activeUpdates.length)} تحديث</span>
            </span>
            <span class="cv-meta-chip">
              ${iconHtml('clock', 'hp-icon hp-icon-sm')}
              <span>آخر نبض: ${escapeHtml(
                formatRelativeTimeAr(cov.latestUpdateAt || cov.updatedAt) || 'الآن'
              )}</span>
            </span>
          </div>

          ${
            cov.tags.length > 0
              ? `
                <div class="cv-tags-wrap">
                  ${cov.tags.map((t) => `<span class="cv-tag-chip">#${escapeHtml(t)}</span>`).join('')}
                </div>
              `
              : ''
          }
        </div>
      </section>

      <section class="cv-panel">
        <div class="cv-panel-head">
          <h2 class="cv-panel-title">
            ${iconHtml('sliders-horizontal', 'hp-icon hp-icon-sm')}
            <span>التحكم في البث والتغطية</span>
          </h2>
        </div>

        <div class="cv-tools-grid">
          <button type="button" class="cv-tool-btn is-primary" data-lv-studio="write-report">
            ${iconHtml('pen-tool', 'hp-icon')}
            <span>تقرير مفصّل</span>
          </button>

          ${
            canManage
              ? `
                <button type="button" class="cv-tool-btn ${
                  isLiveNow ? 'is-warn' : 'is-success'
                }" data-lv-studio="toggle-pause" ${isBusy ? 'disabled' : ''}>
                  ${iconHtml(isLiveNow ? 'pause-circle' : 'play-circle', 'hp-icon')}
                  <span>${
                    isLiveNow ? 'إيقاف مؤقت' : isPaused ? 'استئناف البث' : 'إعادة البث'
                  }</span>
                </button>

                ${
                  !isEnded
                    ? `
                      <button type="button" class="cv-tool-btn" data-lv-studio="end-live" ${
                        isBusy ? 'disabled' : ''
                      }>
                        ${iconHtml('check-circle-2', 'hp-icon')}
                        <span>إنهاء التغطية</span>
                      </button>
                    `
                    : ''
                }

                <button type="button" class="cv-tool-btn ${
                  cov.isBreaking ? 'is-on' : ''
                }" data-lv-studio="toggle-breaking" ${isBusy ? 'disabled' : ''}>
                  ${iconHtml('zap', 'hp-icon')}
                  <span>${cov.isBreaking ? 'عاجل (مفعّل)' : 'وسم عاجل'}</span>
                </button>

                <button type="button" class="cv-tool-btn ${
                  cov.isPinned ? 'is-on' : ''
                }" data-lv-studio="toggle-pin" ${isBusy ? 'disabled' : ''}>
                  ${iconHtml('pin', 'hp-icon')}
                  <span>${cov.isPinned ? 'مثبّت (إلغاء)' : 'تثبيت التغطية'}</span>
                </button>

                <button type="button" class="cv-tool-btn" data-lv-studio="link-posts">
                  ${iconHtml('link-2', 'hp-icon')}
                  <span>ربط مقال</span>
                </button>

                <button type="button" class="cv-tool-btn" data-lv-studio="edit">
                  ${iconHtml('pen-line', 'hp-icon')}
                  <span>تعديل البيانات</span>
                </button>
              `
              : ''
          }

          <button type="button" class="cv-tool-btn" data-lv-studio="copy-link">
            ${iconHtml('link', 'hp-icon')}
            <span>نسخ الرابط</span>
          </button>

          ${
            canDelete
              ? `
                <button type="button" class="cv-tool-btn is-danger" data-lv-studio="delete" ${
                  isBusy ? 'disabled' : ''
                }>
                  ${iconHtml('trash-2', 'hp-icon')}
                  <span>حذف التغطية</span>
                </button>
              `
              : ''
          }
        </div>
      </section>
    `;

    renderIcons(host);
    syncDockForStudio(cov);
  };

  const renderComposerHost = () => {
    const host = container.querySelector('[data-lv-composer-host]');
    if (!host) return;
    const cov = getSelectedCoverage();

    if (!canPost || !cov) {
      host.innerHTML = '';
      return;
    }

    if (cov.status === LIVE_STATUSES.ENDED) {
      host.innerHTML = `
        <section class="cv-panel">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <span style="font-size:0.84rem;color:var(--hp-ink-secondary);font-weight:700;">
              هذه التغطية منتهية ومؤرشفة. لاستكمال بث تحديثات جديدة أعد تشغيل البث من لوحة التحكم.
            </span>
          </div>
        </section>
      `;
      return;
    }

    const typeItems = [
      LIVE_UPDATE_TYPES.UPDATE,
      LIVE_UPDATE_TYPES.BREAKING,
      LIVE_UPDATE_TYPES.STATEMENT,
      LIVE_UPDATE_TYPES.MEDIA,
      LIVE_UPDATE_TYPES.CORRECTION,
    ];
    const isPersonal = composerDraft.authorVisibility === AUTHOR_VISIBILITY.PERSONAL;

    host.innerHTML = `
      <section class="cv-panel is-live-composer">
        <div class="cv-panel-head">
          <h2 class="cv-panel-title">
            ${iconHtml('radio', 'hp-icon hp-icon-sm')}
            <span>بث تحديث مباشر الآن</span>
          </h2>
          <span style="font-size:0.74rem;font-weight:800;color:var(--hp-crimson);">
            ${isPersonal ? 'يظهر باسمك الشخصي' : `ينشر باسم «${escapeHtml(ORG_INFO.defaultAuthorName)}»`}
          </span>
        </div>

        <div class="cv-type-rail" role="radiogroup" aria-label="نوع التحديث">
          ${typeItems
            .map((tKey) => {
              const m = getUpdateTypeMeta(tKey);
              const act = composerDraft.type === tKey;
              return `
                <button
                  type="button"
                  class="cv-type-chip ${act ? 'is-active' : ''}"
                  data-lv-comp-type="${escapeAttr(tKey)}"
                  aria-checked="${act ? 'true' : 'false'}"
                >
                  ${iconHtml(m.icon, 'hp-icon hp-icon-sm')}
                  <span>${escapeHtml(m.label)}</span>
                </button>
              `;
            })
            .join('')}
        </div>

        <div class="cv-field">
          <input
            id="lv-c-title"
            type="text"
            class="cv-input"
            maxlength="140"
            value="${escapeAttr(composerDraft.title)}"
            placeholder="عنوان قصير للتحديث (اختياري)..."
          >
        </div>

        <div class="cv-field">
          <textarea
            id="lv-c-body"
            class="cv-textarea"
            rows="3"
            placeholder="اكتب التحديث الميداني أو التصريح هنا لبثه فوراً..."
          >${escapeHtml(composerDraft.body)}</textarea>
        </div>

        <div class="cv-field">
          <input
            id="lv-c-source"
            type="text"
            class="cv-input"
            maxlength="80"
            value="${escapeAttr(composerDraft.sourceLabel)}"
            placeholder="المصدر أو الموقع الميداني (اختياري، مثال: مراسلنا في التربة)"
          >
        </div>

        ${
          composerDraft.mediaUrl
            ? `
              <div class="cv-media-preview">
                <img src="${escapeAttr(composerDraft.mediaUrl)}" alt="">
                <button type="button" class="cv-media-remove" data-lv-comp="clear-media" aria-label="إزالة الصورة">
                  ${iconHtml('x', 'hp-icon hp-icon-sm')}
                </button>
              </div>
              <input
                id="lv-c-caption"
                type="text"
                class="cv-input"
                maxlength="160"
                value="${escapeAttr(composerDraft.mediaCaption)}"
                placeholder="تعليق توضيحي أسفل الصورة (اختياري)..."
              >
            `
            : ''
        }

        <div class="cv-composer-bar">
          <div class="cv-composer-toggles">
            <button type="button" class="cv-mini-toggle" data-lv-comp="pick-media" ${
              isUploadingUpdateMedia ? 'disabled' : ''
            }>
              ${iconHtml('camera', 'hp-icon hp-icon-sm')}
              <span>${isUploadingUpdateMedia ? 'جارٍ الرفع...' : 'صورة ميدانية'}</span>
            </button>

            <button type="button" class="cv-mini-toggle ${
              composerDraft.isPinned ? 'is-on' : ''
            }" data-lv-comp="toggle-pin">
              ${iconHtml('pin', 'hp-icon hp-icon-sm')}
              <span>تثبيت</span>
            </button>

            <button type="button" class="cv-mini-toggle ${
              isPersonal ? 'is-on' : ''
            }" data-lv-comp="toggle-author">
              ${iconHtml(isPersonal ? 'user-check' : 'shield', 'hp-icon hp-icon-sm')}
              <span>${isPersonal ? 'اسمي الشخصي' : 'اسم المؤسسة'}</span>
            </button>
          </div>

          <button
            type="button"
            class="hp-btn hp-btn-primary hp-btn-sm"
            data-lv-comp="broadcast"
            ${isUploadingUpdateMedia || busyKey === 'broadcast' ? 'disabled' : ''}
          >
            ${iconHtml('send', 'hp-icon hp-icon-sm')}
            <span>بث التحديث الآن</span>
          </button>
        </div>
      </section>
    `;

    renderIcons(host);
  };

  const renderTimelineHostOnly = () => {
    const host = container.querySelector('[data-lv-timeline-host]');
    if (!host) return;

    if (isLoadingUpdates) {
      host.innerHTML = `
        <section class="cv-panel">
          <div class="cv-panel-head">
            <h2 class="cv-panel-title">
              ${iconHtml('activity', 'hp-icon hp-icon-sm')}
              <span>الخط الزمني للتحديثات</span>
            </h2>
          </div>
          <div class="cv-skeleton" style="height:120px;"></div>
        </section>
      `;
      renderIcons(host);
      return;
    }

    host.innerHTML = `
      <section class="cv-panel">
        <div class="cv-panel-head">
          <h2 class="cv-panel-title">
            ${iconHtml('activity', 'hp-icon hp-icon-sm')}
            <span>الخط الزمني المباشر (${activeUpdates.length})</span>
          </h2>
        </div>

        ${
          activeUpdates.length === 0
            ? `
              <div class="cv-empty" style="padding:24px 14px;">
                <span class="cv-empty-icon">${iconHtml('radio', 'hp-icon')}</span>
                <h3>لم يُبث أي تحديث في هذه التغطية بعد</h3>
                <p>استخدم محرّر البث بالأعلى لإرسال أول تحديث عاجل أو صورة ميدانية فوراً.</p>
              </div>
            `
            : `
              <div class="cv-timeline">
                ${activeUpdates
                  .map((u) => {
                    const tm = getUpdateTypeMeta(u.type);
                    const isBreaking = u.type === LIVE_UPDATE_TYPES.BREAKING;
                    const rel = formatRelativeTimeAr(u.createdAt) || 'الآن';
                    const clock = formatClockTimeAr(u.createdAt);

                    return `
                      <article class="cv-tl-item ${u.isPinned ? 'is-pinned' : ''} ${
                      isBreaking ? 'is-breaking' : ''
                    }">
                        <span class="cv-tl-node" aria-hidden="true"></span>

                        <div class="cv-tl-head">
                          <div class="cv-tl-badges">
                            <span class="cv-tl-badge ${tm.toneClass}">
                              ${iconHtml(tm.icon, 'hp-icon hp-icon-sm')}
                              <span>${escapeHtml(tm.label)}</span>
                            </span>
                            ${
                              u.isPinned
                                ? `<span class="cv-tl-badge is-pinned">${iconHtml(
                                    'pin',
                                    'hp-icon hp-icon-sm'
                                  )}<span>مثبّت</span></span>`
                                : ''
                            }
                            ${
                              u.sourceLabel
                                ? `<span class="cv-tl-badge">${escapeHtml(u.sourceLabel)}</span>`
                                : ''
                            }
                          </div>

                          <span class="cv-tl-time">${escapeHtml(
                            clock ? `${clock} • ${rel}` : rel
                          )}</span>
                        </div>

                        ${u.title ? `<h3 class="cv-tl-title">${escapeHtml(u.title)}</h3>` : ''}
                        ${u.body ? `<p class="cv-tl-body">${escapeHtml(u.body)}</p>` : ''}

                        ${
                          u.mediaUrl
                            ? `
                              <figure class="cv-tl-media">
                                <img src="${escapeAttr(u.mediaUrl)}" alt="" loading="lazy">
                                ${
                                  u.mediaCaption
                                    ? `<figcaption>${escapeHtml(u.mediaCaption)}</figcaption>`
                                    : ''
                                }
                              </figure>
                            `
                            : ''
                        }

                        <div class="cv-tl-foot">
                          <span>
                            ${escapeHtml(u.publicAuthorName)}
                            ${
                              canManage && u.authorName && u.authorName !== u.publicAuthorName
                                ? ` (المحرر: ${escapeHtml(u.authorName)})`
                                : ''
                            }
                          </span>

                          <div class="cv-tl-actions">
                            <button
                              type="button"
                              class="cv-tl-act-btn"
                              data-lv-upd-copy="${escapeAttr(u.id)}"
                              title="نسخ نص التحديث"
                            >
                              ${iconHtml('copy', 'hp-icon hp-icon-sm')}
                            </button>
                            ${
                              canPost
                                ? `
                                  <button
                                    type="button"
                                    class="cv-tl-act-btn ${u.isPinned ? 'is-on' : ''}"
                                    data-lv-upd-pin="${escapeAttr(u.id)}"
                                    title="${u.isPinned ? 'إلغاء التثبيت' : 'تثبيت بالأعلى'}"
                                  >
                                    ${iconHtml('pin', 'hp-icon hp-icon-sm')}
                                  </button>
                                  <button
                                    type="button"
                                    class="cv-tl-act-btn"
                                    data-lv-upd-edit="${escapeAttr(u.id)}"
                                    title="تعديل التحديث"
                                  >
                                    ${iconHtml('pen-line', 'hp-icon hp-icon-sm')}
                                  </button>
                                `
                                : ''
                            }
                            ${
                              canManage || canDelete
                                ? `
                                  <button
                                    type="button"
                                    class="cv-tl-act-btn is-danger"
                                    data-lv-upd-del="${escapeAttr(u.id)}"
                                    title="حذف التحديث"
                                  >
                                    ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                                  </button>
                                `
                                : ''
                            }
                          </div>
                        </div>
                      </article>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </section>
    `;

    renderIcons(host);
  };

  const renderLinkedPostsHostOnly = () => {
    const host = container.querySelector('[data-lv-linked-host]');
    const cov = getSelectedCoverage();
    if (!host || !cov) return;

    const linked = getPostsForCoverage(cov.id);
    host.innerHTML = `
      <section class="cv-panel">
        <div class="cv-panel-head">
          <h2 class="cv-panel-title">
            ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
            <span>التقارير والمقالات المرتبطة (${linked.length})</span>
          </h2>
          ${
            canManage
              ? `
                <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-lv-studio="link-posts">
                  ${iconHtml('link-2', 'hp-icon hp-icon-sm')}
                  <span>ربط مقال</span>
                </button>
              `
              : ''
          }
        </div>

        ${
          linked.length === 0
            ? '<div style="font-size:0.82rem;color:var(--hp-ink-muted);text-align:center;padding:10px;">لا توجد تقارير مفصّلة مرتبطة بهذه التغطية بعد.</div>'
            : `
              <div class="cv-linked-list">
                ${linked
                  .map((p) => {
                    const stLabel = POST_STATUS_META?.[p.status]?.label || p.status;
                    return `
                      <div class="cv-linked-row">
                        <span class="cv-linked-thumb" data-lv-open-post="${escapeAttr(p.id)}">
                          ${
                            p.coverImageUrl
                              ? `<img src="${escapeAttr(p.coverImageUrl)}" alt="" loading="lazy">`
                              : iconHtml('newspaper', 'hp-icon')
                          }
                        </span>
                        <div class="cv-linked-info" data-lv-open-post="${escapeAttr(p.id)}">
                          <span class="cv-linked-title">${escapeHtml(
                            p.title || 'منشور بدون عنوان'
                          )}</span>
                          <span class="cv-linked-meta">${escapeHtml(stLabel)} • ${escapeHtml(
                      p.sectionName
                    )} • ${escapeHtml(
                      formatRelativeTimeAr(p.publishedAt || p.updatedAt) || 'الآن'
                    )}</span>
                        </div>
                        ${
                          canManage
                            ? `
                              <button
                                type="button"
                                class="cv-tl-act-btn is-danger"
                                data-lv-unlink-post="${escapeAttr(p.id)}"
                                title="فك الارتباط"
                              >
                                ${iconHtml('unlink', 'hp-icon hp-icon-sm')}
                              </button>
                            `
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </section>
    `;

    renderIcons(host);
  };

  const renderLiveStudio = (cov) => {
    currentMode = 'studio';

    if (!cov) {
      if (isLoading) {
        container.innerHTML = `
          <div class="cv-studio">
            <div class="cv-skeleton"></div>
            <div class="cv-skeleton"></div>
          </div>
        `;
        return;
      }
      selectedCoverageId = '';
      renderListShell();
      return;
    }

    // إذا كانت غرفة البث لنفس التغطية مرسومة بالفعل، نحدّث الأجزاء الديناميكية فقط دون مساس بمحرّر البث
    if (mountedStudioId === cov.id && container.querySelector('[data-lv-studio-top-host]')) {
      renderStudioHeaderAndControls(cov);
      renderLinkedPostsHostOnly();
      if (cov.status === LIVE_STATUSES.ENDED) {
        renderComposerHost();
      }
      return;
    }

    mountedStudioId = cov.id;
    composerDraft = createEmptyComposerDraft();

    container.innerHTML = `
      <div class="cv-studio">
        <div style="display:flex;flex-direction:column;gap:14px;" data-lv-studio-top-host></div>
        <div data-lv-composer-host></div>
        <div data-lv-timeline-host></div>
        <div data-lv-linked-host></div>
        <div class="cv-sheet-backdrop" data-lv-sheet-backdrop hidden></div>
        <input type="file" id="lv-cover-file" accept="image/*" hidden>
        <input type="file" id="lv-update-media-file" accept="image/*" hidden>
      </div>
    `;

    renderStudioHeaderAndControls(cov);
    renderComposerHost();
    renderLinkedPostsHostOnly();
    renderSheetUI();
    attachUpdatesListener(cov.id);
  };

  // ===========================================================================
  // 6. النوافذ السفلية: إنشاء/تعديل تغطية حية + منتقي ربط المقالات
  // ===========================================================================

  const openFormSheet = (existing = null) => {
    editingCoverageId = existing ? existing.id : '';
    formDraft = {
      title: existing?.title || '',
      summary: existing?.summary || '',
      sectionId: existing?.sectionId || sections[0]?.id || 'local',
      governorateId: existing?.governorateId || '',
      status: existing?.status || LIVE_STATUSES.LIVE,
      tagsText: existing?.tags?.join('، ') || '',
      coverImageUrl: existing?.coverImageUrl || '',
      coverImageKey: existing?.coverImageKey || '',
      isBreaking: existing ? Boolean(existing.isBreaking) : true,
      isPinned: Boolean(existing?.isPinned),
    };
    activeSheet = 'form';
    renderSheetUI();
  };

  const openLinkPostsSheet = () => {
    linkSearchQuery = '';
    activeSheet = 'link-posts';
    renderSheetUI();
  };

  const closeSheet = () => {
    activeSheet = '';
    renderSheetUI();
  };

  const renderSheetUI = () => {
    const backdrop = container.querySelector('[data-lv-sheet-backdrop]');
    if (!backdrop) return;

    backdrop.hidden = !activeSheet;
    if (!activeSheet) {
      backdrop.innerHTML = '';
      return;
    }

    if (activeSheet === 'form' && formDraft) {
      const sectionOpts = sections
        .map(
          (s) =>
            `<option value="${escapeAttr(s.id)}" ${
              formDraft.sectionId === s.id ? 'selected' : ''
            }>${escapeHtml(s.name)}</option>`
        )
        .join('');

      const govOpts = YEMEN_GOVERNORATES.map(
        (g) =>
          `<option value="${escapeAttr(g.id)}" ${
            formDraft.governorateId === g.id ? 'selected' : ''
          }>${escapeHtml(g.name)}</option>`
      ).join('');

      backdrop.innerHTML = `
        <div class="cv-sheet" role="dialog" aria-modal="true">
          <div class="cv-sheet-head">
            <span class="cv-sheet-title">
              ${iconHtml('radio', 'hp-icon hp-icon-sm')}
              <span>${editingCoverageId ? 'تعديل بيانات التغطية الحية' : 'فتح تغطية حية جديدة'}</span>
            </span>
            <button type="button" class="cv-tl-act-btn" data-lv-sheet-close aria-label="إغلاق">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="cv-sheet-body">
            <div class="cv-field">
              <label class="cv-label" for="lv-f-title">عنوان التغطية المباشرة *</label>
              <input id="lv-f-title" type="text" class="cv-input" maxlength="140" value="${escapeAttr(
                formDraft.title
              )}" placeholder="مثال: تغطية مباشرة لتطورات السيول في مديريات الحجرية">
            </div>

            <div class="cv-field">
              <label class="cv-label" for="lv-f-summary">ملخص افتتاحي للتغطية</label>
              <textarea id="lv-f-summary" class="cv-textarea" rows="2" placeholder="نبذة سريعة تظهر في أعلى صفحة التغطية المباشرة...">${escapeHtml(
                formDraft.summary
              )}</textarea>
            </div>

            <div class="cv-two-cols">
              <div class="cv-field">
                <label class="cv-label" for="lv-f-section">القسم</label>
                <select id="lv-f-section" class="cv-select">${sectionOpts}</select>
              </div>
              <div class="cv-field">
                <label class="cv-label" for="lv-f-gov">المحافظة (اختياري)</label>
                <select id="lv-f-gov" class="cv-select">
                  <option value="">— غير محددة —</option>
                  ${govOpts}
                </select>
              </div>
            </div>

            <div class="cv-two-cols">
              <div class="cv-field">
                <label class="cv-label" for="lv-f-status">حالة البث</label>
                <select id="lv-f-status" class="cv-select">
                  <option value="${LIVE_STATUSES.LIVE}" ${
        formDraft.status === LIVE_STATUSES.LIVE ? 'selected' : ''
      }>مباشر الآن</option>
                  <option value="${LIVE_STATUSES.PAUSED}" ${
        formDraft.status === LIVE_STATUSES.PAUSED ? 'selected' : ''
      }>متوقفة مؤقتاً</option>
                  <option value="${LIVE_STATUSES.ENDED}" ${
        formDraft.status === LIVE_STATUSES.ENDED ? 'selected' : ''
      }>منتهية ومؤرشفة</option>
                </select>
              </div>
              <div class="cv-field">
                <label class="cv-label" for="lv-f-tags">الوسوم (مفصولة بفاصلة)</label>
                <input id="lv-f-tags" type="text" class="cv-input" value="${escapeAttr(
                  formDraft.tagsText
                )}" placeholder="عاجل، مباشر، تعز">
              </div>
            </div>

            <div class="cv-composer-toggles">
              <button type="button" class="cv-mini-toggle ${
                formDraft.isBreaking ? 'is-on' : ''
              }" data-lv-form="toggle-breaking">
                ${iconHtml('zap', 'hp-icon hp-icon-sm')}
                <span>وسم «عاجل» للتغطية</span>
              </button>
              <button type="button" class="cv-mini-toggle ${
                formDraft.isPinned ? 'is-on' : ''
              }" data-lv-form="toggle-pin">
                ${iconHtml('pin', 'hp-icon hp-icon-sm')}
                <span>تثبيت في الصدارة</span>
              </button>
            </div>

            <div class="cv-field">
              <span class="cv-label">صورة غلاف التغطية</span>
              ${
                formDraft.coverImageUrl
                  ? `
                    <div class="cv-media-preview">
                      <img src="${escapeAttr(formDraft.coverImageUrl)}" alt="">
                      <button type="button" class="cv-media-remove" data-lv-form="clear-cover" aria-label="إزالة الغلاف">
                        ${iconHtml('x', 'hp-icon hp-icon-sm')}
                      </button>
                    </div>
                  `
                  : ''
              }
              <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-lv-form="pick-cover" ${
                isUploadingCover ? 'disabled' : ''
              }>
                ${iconHtml('image-plus', 'hp-icon hp-icon-sm')}
                <span>${
                  isUploadingCover
                    ? 'جارٍ رفع الغلاف...'
                    : formDraft.coverImageUrl
                    ? 'تغيير صورة الغلاف'
                    : 'رفع صورة غلاف'
                }</span>
              </button>
            </div>
          </div>

          <div class="cv-sheet-foot">
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-lv-sheet-close>إلغاء</button>
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-lv-form="submit" ${
              isUploadingCover ? 'disabled' : ''
            }>
              ${iconHtml('radio', 'hp-icon hp-icon-sm')}
              <span>${editingCoverageId ? 'حفظ التعديلات' : 'بدء التغطية الآن'}</span>
            </button>
          </div>
        </div>
      `;
      renderIcons(backdrop);
      return;
    }

    if (activeSheet === 'link-posts') {
      const q = linkSearchQuery.trim().toLowerCase();
      const candidates = allPosts
        .filter((p) => p.liveCoverageId !== selectedCoverageId)
        .filter((p) => {
          if (!q) return true;
          return (
            p.title.toLowerCase().includes(q) ||
            p.sectionName.toLowerCase().includes(q) ||
            p.tags.some((t) => t.toLowerCase().includes(q))
          );
        })
        .slice(0, 24);

      backdrop.innerHTML = `
        <div class="cv-sheet" role="dialog" aria-modal="true">
          <div class="cv-sheet-head">
            <span class="cv-sheet-title">
              ${iconHtml('link-2', 'hp-icon hp-icon-sm')}
              <span>ربط تقرير بالتغطية الحية</span>
            </span>
            <button type="button" class="cv-tl-act-btn" data-lv-sheet-close aria-label="إغلاق">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="cv-sheet-body">
            <div class="cv-search-wrap">
              <span class="cv-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
              <input id="lv-link-search" type="search" class="cv-search-input" value="${escapeAttr(
                linkSearchQuery
              )}" placeholder="ابحث بعنوان المنشور لربطه..." autocomplete="off">
            </div>

            ${
              candidates.length === 0
                ? '<div style="padding:18px;text-align:center;color:var(--hp-ink-muted);font-size:0.84rem;">لا توجد منشورات أخرى متاحة للربط.</div>'
                : `
                  <div class="cv-linked-list">
                    ${candidates
                      .map(
                        (p) => `
                          <div class="cv-linked-row">
                            <div class="cv-linked-info">
                              <span class="cv-linked-title">${escapeHtml(
                                p.title || 'منشور بدون عنوان'
                              )}</span>
                              <span class="cv-linked-meta">${escapeHtml(
                                p.sectionName
                              )} • ${escapeHtml(
                          formatRelativeTimeAr(p.updatedAt || p.createdAt) || 'الآن'
                        )}</span>
                            </div>
                            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-lv-do-link="${escapeAttr(
                              p.id
                            )}">ربط</button>
                          </div>
                        `
                      )
                      .join('')}
                  </div>
                `
            }
          </div>
        </div>
      `;
      renderIcons(backdrop);
    }
  };

  // ===========================================================================
  // 7. التنقل والإجراءات التحريرية
  // ===========================================================================

  const openStudio = (coverageId) => {
    const found = coverages.find((c) => c.id === coverageId);
    if (!found) return;
    savedScrollY = window.scrollY || 0;
    selectedCoverageId = found.id;
    window.scrollTo(0, 0);
    renderLiveStudio(found);
  };

  const closeStudio = () => {
    selectedCoverageId = '';
    mountedStudioId = '';
    detachUpdatesListener();
    clearAdaptiveDock(DOCK_ID);
    renderListShell();
    window.requestAnimationFrame(() => window.scrollTo(0, savedScrollY));
  };

  const handleWriteReportInCoverage = async (cov) => {
    const payload = {
      liveCoverageId: cov.id,
      sectionId: cov.sectionId,
      governorateId: cov.governorateId,
      tags: cov.tags,
      contextLabel: `تقرير مرتبط بالتغطية الحية: ${cov.title}`,
    };
    if (typeof appState.setModuleHandoff === 'function') {
      appState.setModuleHandoff('notebook', payload);
    } else if (typeof appState.pushModuleHandoff === 'function') {
      appState.pushModuleHandoff('notebook', payload);
    }
    await navigateTo('notebook', { liveCoverageId: cov.id });
  };

  const runGuarded = async (key, btn, fn) => {
    if (busyKey) return;
    busyKey = key;
    if (btn instanceof HTMLButtonElement) setButtonBusy(btn, true);
    try {
      await fn();
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر تنفيذ الإجراء المطلوب.', {
          type: 'error',
          duration: 4800,
        });
      }
    } finally {
      busyKey = '';
      if (!disposed && btn instanceof HTMLButtonElement) setButtonBusy(btn, false);
    }
  };

  // ===========================================================================
  // 8. الرسم المبدئي والاشتراك اللحظي في التغطيات والمنشورات
  // ===========================================================================

  if (selectedCoverageId) renderLiveStudio(null);
  else renderListShell();

  const unsubCoverages = subscribeLiveCoverages({
    onData: (list) => {
      if (disposed) return;
      isLoading = false;
      loadError = '';
      coverages = list;
      searchIndex.updateItems(coverages);

      if (selectedCoverageId) {
        const cur = getSelectedCoverage();
        if (cur) renderLiveStudio(cur);
        else {
          selectedCoverageId = '';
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
      if (selectedCoverageId) {
        selectedCoverageId = '';
        renderListShell();
      } else {
        renderListBodyOnly();
      }
    },
  });

  const unsubPosts = subscribeStudioPosts({
    maxItems: 160,
    onData: (list) => {
      if (disposed) return;
      allPosts = list;
      if (currentMode === 'studio') {
        renderLinkedPostsHostOnly();
      } else if (currentMode === 'list') {
        renderListBodyOnly();
      }
    },
  });

  // ===========================================================================
  // 9. معالجة أحداث الإدخال والملفات والنقر
  // ===========================================================================

  const onInput = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.id === 'lv-search' && t instanceof HTMLInputElement) {
      searchQuery = t.value;
      renderListBodyOnly();
    } else if (t.id === 'lv-link-search' && t instanceof HTMLInputElement) {
      linkSearchQuery = t.value;
      renderSheetUI();
      const inp = container.querySelector('#lv-link-search');
      if (inp instanceof HTMLInputElement) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    } else if (t.id === 'lv-c-title' && t instanceof HTMLInputElement) {
      composerDraft.title = t.value;
    } else if (t.id === 'lv-c-body' && t instanceof HTMLTextAreaElement) {
      composerDraft.body = t.value;
    } else if (t.id === 'lv-c-source' && t instanceof HTMLInputElement) {
      composerDraft.sourceLabel = t.value;
    } else if (t.id === 'lv-c-caption' && t instanceof HTMLInputElement) {
      composerDraft.mediaCaption = t.value;
    } else if (formDraft) {
      if (t.id === 'lv-f-title' && t instanceof HTMLInputElement) formDraft.title = t.value;
      else if (t.id === 'lv-f-summary' && t instanceof HTMLTextAreaElement) formDraft.summary = t.value;
      else if (t.id === 'lv-f-tags' && t instanceof HTMLInputElement) formDraft.tagsText = t.value;
    }
  };

  const onChange = async (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (formDraft) {
      if (t.id === 'lv-f-section' && t instanceof HTMLSelectElement) formDraft.sectionId = t.value;
      else if (t.id === 'lv-f-gov' && t instanceof HTMLSelectElement) formDraft.governorateId = t.value;
      else if (t.id === 'lv-f-status' && t instanceof HTMLSelectElement) formDraft.status = t.value;
    }

    if (t.id === 'lv-cover-file' && t instanceof HTMLInputElement) {
      const file = t.files?.[0];
      t.value = '';
      if (!file || !formDraft) return;

      isUploadingCover = true;
      renderSheetUI();
      try {
        const up = await uploadCoveragePhotoFile(file, { folder: 'live/covers' });
        if (!disposed && formDraft) {
          formDraft.coverImageUrl = up.url;
          formDraft.coverImageKey = up.key || '';
          showToast('تم رفع غلاف التغطية بنجاح.', { type: 'success' });
        }
      } catch (err) {
        if (!disposed) showToast(err?.message || 'تعذّر رفع صورة الغلاف.', { type: 'error' });
      } finally {
        isUploadingCover = false;
        if (!disposed) renderSheetUI();
      }
      return;
    }

    if (t.id === 'lv-update-media-file' && t instanceof HTMLInputElement) {
      const file = t.files?.[0];
      t.value = '';
      if (!file) return;

      isUploadingUpdateMedia = true;
      renderComposerHost();
      try {
        const up = await uploadCoveragePhotoFile(file, { folder: 'live/updates' });
        if (!disposed) {
          composerDraft.mediaUrl = up.url;
          if (composerDraft.type === LIVE_UPDATE_TYPES.UPDATE) {
            composerDraft.type = LIVE_UPDATE_TYPES.MEDIA;
          }
          showToast('تم رفع الصورة الميدانية وجاهزة للبث.', { type: 'success' });
        }
      } catch (err) {
        if (!disposed) showToast(err?.message || 'تعذّر رفع الصورة الميدانية.', { type: 'error' });
      } finally {
        isUploadingUpdateMedia = false;
        if (!disposed) renderComposerHost();
      }
    }
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    if (el.hasAttribute('data-lv-sheet-backdrop') || el.closest('[data-lv-sheet-close]')) {
      closeSheet();
      return;
    }

    const openCard = el.closest('[data-lv-open]');
    if (openCard instanceof HTMLElement) {
      openStudio(openCard.getAttribute('data-lv-open') || '');
      return;
    }

    const tabBtn = el.closest('[data-lv-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const next = tabBtn.getAttribute('data-lv-tab') || 'all';
      if (next !== activeTab) {
        activeTab = next;
        renderListBodyOnly();
      }
      return;
    }

    const listAct = el.closest('[data-lv-action]');
    if (listAct instanceof HTMLButtonElement) {
      const act = listAct.getAttribute('data-lv-action');
      if (act === 'create-live') openFormSheet(null);
      else if (act === 'clear-search') {
        searchQuery = '';
        const inp = container.querySelector('#lv-search');
        if (inp instanceof HTMLInputElement) {
          inp.value = '';
          inp.focus();
        }
        renderListBodyOnly();
      } else if (act === 'reset-filters') {
        searchQuery = '';
        activeTab = 'all';
        renderListShell();
      }
      return;
    }

    // إجراءات محرّر البث المباشر
    const compTypeBtn = el.closest('[data-lv-comp-type]');
    if (compTypeBtn instanceof HTMLButtonElement) {
      composerDraft.type = compTypeBtn.getAttribute('data-lv-comp-type') || LIVE_UPDATE_TYPES.UPDATE;
      renderComposerHost();
      return;
    }

    const compBtn = el.closest('[data-lv-comp]');
    if (compBtn instanceof HTMLButtonElement) {
      const op = compBtn.getAttribute('data-lv-comp');
      if (op === 'pick-media') {
        container.querySelector('#lv-update-media-file')?.click();
      } else if (op === 'clear-media') {
        composerDraft.mediaUrl = '';
        composerDraft.mediaCaption = '';
        renderComposerHost();
      } else if (op === 'toggle-pin') {
        composerDraft.isPinned = !composerDraft.isPinned;
        renderComposerHost();
      } else if (op === 'toggle-author') {
        composerDraft.authorVisibility =
          composerDraft.authorVisibility === AUTHOR_VISIBILITY.PERSONAL
            ? AUTHOR_VISIBILITY.INSTITUTION
            : AUTHOR_VISIBILITY.PERSONAL;
        renderComposerHost();
      } else if (op === 'broadcast') {
        const cov = getSelectedCoverage();
        if (!cov) return;
        await runGuarded('broadcast', compBtn, async () => {
          await addLiveUpdate(
            cov.id,
            composerDraft,
            Math.max(cov.updatesCount, activeUpdates.length)
          );
          if (!disposed) {
            composerDraft = createEmptyComposerDraft();
            renderComposerHost();
            showToast('تم بث التحديث المباشر بنجاح.', { type: 'success' });
          }
        });
      }
      return;
    }

    // إجراءات عناصر الخط الزمني (نسخ / تثبيت / تعديل / حذف)
    const copyUpdId = el.closest('[data-lv-upd-copy]')?.getAttribute('data-lv-upd-copy');
    if (copyUpdId) {
      const u = activeUpdates.find((x) => x.id === copyUpdId);
      if (u) {
        const text = `${u.title ? `${u.title}\n` : ''}${u.body}`.trim();
        await copyToClipboard(text, 'تم نسخ نص التحديث.');
      }
      return;
    }

    const pinUpdBtn = el.closest('[data-lv-upd-pin]');
    if (pinUpdBtn instanceof HTMLButtonElement) {
      const uid = pinUpdBtn.getAttribute('data-lv-upd-pin') || '';
      const u = activeUpdates.find((x) => x.id === uid);
      if (!u || !selectedCoverageId) return;
      await runGuarded('pin-upd', pinUpdBtn, async () => {
        await updateLiveUpdate(selectedCoverageId, u.id, { isPinned: !u.isPinned });
        showToast(!u.isPinned ? 'تم تثبيت التحديث في أعلى الخط الزمني.' : 'تم إلغاء التثبيت.', {
          type: 'info',
        });
      });
      return;
    }

    const editUpdBtn = el.closest('[data-lv-upd-edit]');
    if (editUpdBtn instanceof HTMLButtonElement) {
      const uid = editUpdBtn.getAttribute('data-lv-upd-edit') || '';
      const u = activeUpdates.find((x) => x.id === uid);
      if (!u || !selectedCoverageId) return;
      const nextBody = await promptModal({
        title: 'تعديل نص التحديث المباشر',
        icon: 'pen-line',
        label: 'نص التحديث',
        defaultValue: u.body,
        multiline: true,
        required: true,
        confirmText: 'حفظ التعديل',
        cancelText: 'إلغاء',
      });
      if (!nextBody || disposed) return;
      await runGuarded('edit-upd', editUpdBtn, async () => {
        await updateLiveUpdate(selectedCoverageId, u.id, { body: nextBody });
        showToast('تم تعديل التحديث بنجاح.', { type: 'success' });
      });
      return;
    }

    const delUpdBtn = el.closest('[data-lv-upd-del]');
    if (delUpdBtn instanceof HTMLButtonElement) {
      const uid = delUpdBtn.getAttribute('data-lv-upd-del') || '';
      if (!uid || !selectedCoverageId) return;
      const ok = await confirmModal({
        title: 'حذف التحديث المباشر',
        icon: 'trash-2',
        tone: 'danger',
        message: 'سيتم حذف هذا التحديث نهائياً من الخط الزمني للتغطية. هل أنت متأكد؟',
        confirmText: 'حذف نهائي',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;
      await runGuarded('del-upd', delUpdBtn, async () => {
        await deleteLiveUpdate(selectedCoverageId, uid, activeUpdates.length);
        showToast('تم حذف التحديث.', { type: 'info' });
      });
      return;
    }

    // المقالات المرتبطة بالتغطية
    const openPostEl = el.closest('[data-lv-open-post]');
    if (openPostEl instanceof HTMLElement) {
      const pid = openPostEl.getAttribute('data-lv-open-post') || '';
      if (pid) await navigateTo('posts', { postId: pid });
      return;
    }

    const unlinkBtn = el.closest('[data-lv-unlink-post]');
    if (unlinkBtn instanceof HTMLButtonElement) {
      const pid = unlinkBtn.getAttribute('data-lv-unlink-post') || '';
      if (!pid) return;
      await runGuarded('unlink', unlinkBtn, async () => {
        await unlinkPostFromLiveCoverage(pid);
        showToast('تم فك ارتباط التقرير من التغطية.', { type: 'info' });
      });
      return;
    }

    const linkBtn = el.closest('[data-lv-do-link]');
    if (linkBtn instanceof HTMLButtonElement) {
      const pid = linkBtn.getAttribute('data-lv-do-link') || '';
      if (!pid || !selectedCoverageId) return;
      await runGuarded('link', linkBtn, async () => {
        await linkPostToLiveCoverage(pid, selectedCoverageId);
        showToast('تم ربط التقرير بالتغطية الحية.', { type: 'success' });
        renderSheetUI();
      });
      return;
    }

    // نافذة إنشاء/تعديل التغطية
    const formBtn = el.closest('[data-lv-form]');
    if (formBtn instanceof HTMLButtonElement && formDraft) {
      const op = formBtn.getAttribute('data-lv-form');
      if (op === 'pick-cover') {
        container.querySelector('#lv-cover-file')?.click();
      } else if (op === 'clear-cover') {
        formDraft.coverImageUrl = '';
        formDraft.coverImageKey = '';
        renderSheetUI();
      } else if (op === 'toggle-breaking') {
        formDraft.isBreaking = !formDraft.isBreaking;
        renderSheetUI();
      } else if (op === 'toggle-pin') {
        formDraft.isPinned = !formDraft.isPinned;
        renderSheetUI();
      } else if (op === 'submit') {
        await runGuarded('save-live', formBtn, async () => {
          const res = await saveLiveCoverage(
            {
              title: formDraft.title,
              summary: formDraft.summary,
              sectionId: formDraft.sectionId,
              governorateId: formDraft.governorateId,
              status: formDraft.status,
              tags: formDraft.tagsText,
              coverImageUrl: formDraft.coverImageUrl,
              coverImageKey: formDraft.coverImageKey,
              isBreaking: formDraft.isBreaking,
              isPinned: formDraft.isPinned,
            },
            { coverageId: editingCoverageId }
          );
          if (!disposed) {
            closeSheet();
            showToast(
              editingCoverageId ? 'تم تحديث بيانات التغطية.' : 'تم فتح غرفة التغطية الحية بنجاح.',
              { type: 'success' }
            );
            if (!editingCoverageId && res.id) {
              selectedCoverageId = res.id;
            }
          }
        });
      }
      return;
    }

    // أزرار التحكم داخل غرفة البث
    const studioBtn = el.closest('[data-lv-studio]');
    if (studioBtn instanceof HTMLButtonElement) {
      const op = studioBtn.getAttribute('data-lv-studio');
      const cov = getSelectedCoverage();
      if (op === 'back') {
        closeStudio();
        return;
      }
      if (!cov) return;

      if (op === 'write-report') {
        await handleWriteReportInCoverage(cov);
      } else if (op === 'link-posts') {
        openLinkPostsSheet();
      } else if (op === 'edit') {
        openFormSheet(cov);
      } else if (op === 'copy-link') {
        await copyToClipboard(buildPublicLiveUrl(cov), 'تم نسخ رابط التغطية الحية.');
      } else if (op === 'toggle-pause') {
        const nextStatus =
          cov.status === LIVE_STATUSES.LIVE ? LIVE_STATUSES.PAUSED : LIVE_STATUSES.LIVE;
        await runGuarded('status', studioBtn, async () => {
          await setLiveCoverageStatus(cov.id, nextStatus);
          if (nextStatus === LIVE_STATUSES.LIVE) {
            renderComposerHost();
          }
          showToast(
            nextStatus === LIVE_STATUSES.LIVE ? 'تم استئناف البث المباشر.' : 'تم إيقاف البث مؤقتاً.',
            { type: 'success' }
          );
        });
      } else if (op === 'end-live') {
        const ok = await confirmModal({
          title: 'إنهاء وأرشفة التغطية الحية',
          icon: 'check-circle-2',
          tone: 'warning',
          message: 'سيتم إغلاق البث المباشر لهذه التغطية مع بقاء جميع التحديثات في الأرشيف. هل تؤكد الإنهاء؟',
          confirmText: 'إنهاء التغطية',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        await runGuarded('end', studioBtn, async () => {
          await setLiveCoverageStatus(cov.id, LIVE_STATUSES.ENDED);
          showToast('تم إنهاء التغطية ونقلها إلى الأرشيف.', { type: 'info' });
        });
      } else if (op === 'toggle-breaking') {
        await runGuarded('breaking', studioBtn, async () => {
          await toggleLiveCoverageFlags(cov.id, { isBreaking: !cov.isBreaking });
          showToast(!cov.isBreaking ? 'تم تفعيل وسم «عاجل».' : 'تم إيقاف وسم «عاجل».', {
            type: 'success',
          });
        });
      } else if (op === 'toggle-pin') {
        await runGuarded('pin', studioBtn, async () => {
          await toggleLiveCoverageFlags(cov.id, { isPinned: !cov.isPinned });
          showToast(!cov.isPinned ? 'تم تثبيت التغطية.' : 'تم إلغاء التثبيت.', {
            type: 'success',
          });
        });
      } else if (op === 'delete') {
        const ok = await confirmModal({
          title: 'حذف التغطية الحية نهائياً',
          icon: 'trash-2',
          tone: 'danger',
          message: `سيتم حذف تغطية «${cov.title}» نهائياً من النظام. هل أنت متأكد؟`,
          confirmText: 'حذف نهائي',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        await runGuarded('delete', studioBtn, async () => {
          await deleteLiveCoverageById(cov.id);
          showToast('تم حذف التغطية الحية.', { type: 'info' });
          closeStudio();
        });
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    detachUpdatesListener();
    if (typeof unsubCoverages === 'function') unsubCoverages();
    if (typeof unsubPosts === 'function') unsubPosts();
    clearAdaptiveDock(DOCK_ID);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderLiveView;

// === END OF js/views/live/live.js ===
