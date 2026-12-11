// =============================================================================
// شاشة «ملفات القضايا الحية» + «استوديو ملف القضية» — استوديو حجرية برس
// بطاقات زجاجية (16:9) + بحث ذكي + حقائق رئيسية + ربط المقالات وكتابة خبر داخل الملف
// مزامنة لحظية مع Firestore + رفع غلاف مضغوط لـ R2 + شريط سفلي متكيّف
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import {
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
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import {
  DOSSIER_STATUSES,
  DOSSIER_STATUS_META,
  canDeleteDossier,
  canManageDossiers,
  deleteDossierById,
  linkPostToDossier,
  saveDossier,
  subscribeDossiers,
  unlinkPostFromDossier,
  updateDossierFlags,
  uploadCoveragePhotoFile,
} from '../../services/coverage-service.js';
import { subscribeStudioPosts } from '../../services/posts-service.js';
import { clearAdaptiveDock, setAdaptiveDock } from '../../shell/dock.js';

const DOCK_ID = 'dossier-studio';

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

function buildPublicDossierUrl(dossier) {
  const base = String(
    appState.getState().settings?.domains?.publicOrigin ||
      ORG_INFO.publicOrigin ||
      'https://hujariyapress.rawi-ye.com'
  ).replace(/\/+$/, '');
  const slugPart = dossier.slug ? encodeURIComponent(dossier.slug) : encodeURIComponent(dossier.id);
  return `${base}/#/dossier/${slugPart}`;
}

function getDossierStatusMeta(status) {
  return DOSSIER_STATUS_META[status] || DOSSIER_STATUS_META.active;
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «ملفات القضايا الحية»
// =============================================================================

export async function renderDossiersView(container, params = {}) {
  if (!container) return () => {};
  ensureCoverageStylesheet();

  let disposed = false;
  let isLoading = true;
  let loadError = '';
  let dossiers = [];
  let allPosts = [];

  let activeTab = 'all'; // all | active | monitoring | closed
  let searchQuery = '';
  let selectedDossierId = String(params?.dossierId || params?.id || '').trim();
  let savedScrollY = 0;
  let currentMode = ''; // 'list' | 'studio'
  let busyKey = '';

  // حالة النوافذ السفلية (إنشاء/تعديل ملف + منتقي ربط المقالات)
  let activeSheet = ''; // '' | 'form' | 'link-posts'
  let editingDossierId = '';
  let formDraft = null;
  let isUploadingCover = false;
  let linkSearchQuery = '';

  const state = appState.getState();
  const canManage = canManageDossiers(state);
  const canDelete = canDeleteDossier(state);
  const sections =
    Array.isArray(state.settings?.sections) && state.settings.sections.length > 0
      ? state.settings.sections
      : DEFAULT_SECTIONS;

  const searchIndex = createSmartSearchIndex([], {
    fields: [
      { key: 'title', weight: 3.8 },
      { key: 'tags', weight: 2.6 },
      { key: 'summary', weight: 2.0 },
      { key: 'sectionName', weight: 1.8 },
      { key: 'governorateName', weight: 1.8 },
    ],
    pinnedKey: 'isPinned',
  });

  const getSelectedDossier = () =>
    selectedDossierId ? dossiers.find((d) => d.id === selectedDossierId) || null : null;

  const getPostsForDossier = (dossierId) =>
    allPosts.filter((p) => p.dossierId === dossierId);

  const computeCounts = () => {
    const counts = { all: dossiers.length, active: 0, monitoring: 0, closed: 0 };
    for (const d of dossiers) {
      if (d.status === DOSSIER_STATUSES.ACTIVE) counts.active += 1;
      else if (d.status === DOSSIER_STATUSES.MONITORING) counts.monitoring += 1;
      else counts.closed += 1;
    }
    return counts;
  };

  const getFilteredDossiers = () => {
    const base = searchQuery.trim() ? searchIndex.search(searchQuery) : dossiers;
    if (activeTab === 'all') return base;
    return base.filter((d) => d.status === activeTab);
  };

  // ===========================================================================
  // 3. الشريط السفلي المتكيّف داخل «استوديو ملف القضية»
  // ===========================================================================

  const syncDockForStudio = (dossier) => {
    if (!dossier || disposed) {
      clearAdaptiveDock(DOCK_ID);
      return;
    }

    const middleItems = [];
    if (canManage) {
      middleItems.push(
        {
          id: 'link-post',
          label: 'ربط مقال',
          icon: 'link-2',
          variant: 'soft',
        },
        {
          id: 'edit',
          icon: 'pen-line',
          title: 'تعديل الملف',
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
          id: 'write-post',
          label: 'خبر في الملف',
          icon: 'pen-tool',
          variant: 'primary',
        },
      ],
      onAction: async (actionId) => {
        const latest = getSelectedDossier();
        if (!latest) return;
        if (actionId === 'back') closeStudio();
        else if (actionId === 'write-post') await handleWritePostInDossier(latest);
        else if (actionId === 'link-post') openLinkPostsSheet();
        else if (actionId === 'edit') openFormSheet(latest);
      },
    });
  };

  // ===========================================================================
  // 4. رسم قائمة ملفات القضايا (بطاقات زجاجية 16:9)
  // ===========================================================================

  const buildDossierCardHtml = (dossier) => {
    const meta = getDossierStatusMeta(dossier.status);
    const linkedCount = getPostsForDossier(dossier.id).length;
    const timeLabel = formatRelativeTimeAr(dossier.updatedAt || dossier.createdAt);

    return `
      <article
        class="cv-card ${dossier.isPinned ? 'is-pinned' : ''}"
        data-dsr-open="${escapeAttr(dossier.id)}"
        role="button"
        tabindex="0"
      >
        <div class="cv-card-media-wrap">
          <div class="cv-card-media">
            ${
              dossier.coverImageUrl
                ? `<img src="${escapeAttr(dossier.coverImageUrl)}" alt="${escapeAttr(
                    dossier.title
                  )}" loading="lazy">`
                : `
                  <div class="cv-card-media-fallback">
                    ${iconHtml('folder-kanban', 'hp-icon hp-icon-lg')}
                    <span>${escapeHtml(dossier.sectionName || 'ملف قضية')}</span>
                  </div>
                `
            }
            <span class="cv-card-scrim" aria-hidden="true"></span>

            <div class="cv-media-top">
              <span class="cv-glass-pill ${meta.pillClass}">
                ${iconHtml(meta.icon, 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(meta.label)}</span>
              </span>
              ${
                dossier.isPinned
                  ? `<span class="cv-glass-pill is-pinned">${iconHtml(
                      'pin',
                      'hp-icon hp-icon-sm'
                    )}<span>مثبّت</span></span>`
                  : ''
              }
              ${
                dossier.isFeatured
                  ? `<span class="cv-glass-pill is-featured">${iconHtml(
                      'sparkles',
                      'hp-icon hp-icon-sm'
                    )}<span>مميّز</span></span>`
                  : ''
              }
            </div>

            <div class="cv-media-bottom">
              <span class="cv-media-chip">
                ${iconHtml('layers', 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(dossier.sectionName)}</span>
              </span>
              <span class="cv-media-chip">
                ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
                <span>${linkedCount} مادة</span>
              </span>
            </div>
          </div>
        </div>

        <div class="cv-card-body">
          <h3 class="cv-card-title">${escapeHtml(dossier.title)}</h3>
          ${
            dossier.summary
              ? `<p class="cv-card-summary">${escapeHtml(dossier.summary)}</p>`
              : ''
          }
        </div>

        <div class="cv-card-foot">
          <div class="cv-card-metrics">
            <span class="cv-metric">
              ${iconHtml('list-checks', 'hp-icon hp-icon-sm')}
              <span>${dossier.keyFacts.length} حقائق</span>
            </span>
            ${
              dossier.governorateName
                ? `<span class="cv-metric">${iconHtml(
                    'map-pin',
                    'hp-icon hp-icon-sm'
                  )}<span>${escapeHtml(dossier.governorateName)}</span></span>`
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
            <span>فتح الملف</span>
            ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
          </span>
        </div>
      </article>
    `;
  };

  const renderListBodyOnly = () => {
    const statsHost = container.querySelector('[data-dsr-stats-host]');
    const tabsHost = container.querySelector('[data-dsr-tabs-host]');
    const listHost = container.querySelector('[data-dsr-list-host]');
    const clearBtn = container.querySelector('[data-dsr-action="clear-search"]');
    if (!listHost) return;

    if (clearBtn instanceof HTMLElement) {
      clearBtn.hidden = !searchQuery;
    }

    const counts = computeCounts();

    if (statsHost) {
      statsHost.innerHTML = `
        <button type="button" class="cv-stat-box ${counts.active > 0 ? 'is-live-alert' : ''}" data-dsr-tab="active">
          <span class="cv-stat-num">${counts.active}</span>
          <span class="cv-stat-label">ملفات نشطة</span>
        </button>
        <button type="button" class="cv-stat-box" data-dsr-tab="monitoring">
          <span class="cv-stat-num">${counts.monitoring}</span>
          <span class="cv-stat-label">قيد المتابعة</span>
        </button>
        <button type="button" class="cv-stat-box" data-dsr-tab="closed">
          <span class="cv-stat-num">${counts.closed}</span>
          <span class="cv-stat-label">مغلقة</span>
        </button>
        <button type="button" class="cv-stat-box" data-dsr-tab="all">
          <span class="cv-stat-num">${counts.all}</span>
          <span class="cv-stat-label">الإجمالي</span>
        </button>
      `;
    }

    if (tabsHost) {
      const tabs = [
        { id: 'all', label: 'الكل', count: counts.all },
        { id: DOSSIER_STATUSES.ACTIVE, label: 'نشط', count: counts.active },
        { id: DOSSIER_STATUSES.MONITORING, label: 'قيد المتابعة', count: counts.monitoring },
        { id: DOSSIER_STATUSES.CLOSED, label: 'مغلق', count: counts.closed },
      ];
      tabsHost.innerHTML = tabs
        .map(
          (t) => `
            <button
              type="button"
              role="tab"
              class="cv-tab ${activeTab === t.id ? 'is-active' : ''}"
              data-dsr-tab="${escapeAttr(t.id)}"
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
          <h3>تعذّر تحميل ملفات القضايا</h3>
          <p>${escapeHtml(loadError)}</p>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    const filtered = getFilteredDossiers();
    if (filtered.length === 0) {
      const hasFilter = Boolean(searchQuery.trim() || activeTab !== 'all');
      listHost.innerHTML = `
        <div class="cv-empty">
          <span class="cv-empty-icon">${iconHtml(
            hasFilter ? 'search-x' : 'folder-kanban',
            'hp-icon hp-icon-lg'
          )}</span>
          <h3>${hasFilter ? 'لا توجد ملفات مطابقة للبحث' : 'لا توجد ملفات قضايا بعد'}</h3>
          <p>${
            hasFilter
              ? 'جرّب تغيير عبارة البحث أو عرض جميع الملفات.'
              : 'أنشئ أول ملف قضية لتجميع التقارير والأخبار المرتبطة بحدث ممتد في صفحة واحدة.'
          }</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${
              hasFilter
                ? `<button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-dsr-action="reset-filters">${iconHtml(
                    'rotate-ccw',
                    'hp-icon hp-icon-sm'
                  )}<span>عرض الكل</span></button>`
                : ''
            }
            ${
              canManage
                ? `<button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-dsr-action="create-dossier">${iconHtml(
                    'plus',
                    'hp-icon hp-icon-sm'
                  )}<span>ملف قضية جديد</span></button>`
                : ''
            }
          </div>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    listHost.innerHTML = `<div class="cv-grid">${filtered.map(buildDossierCardHtml).join('')}</div>`;
    renderIcons(listHost);
  };

  const renderListShell = () => {
    currentMode = 'list';
    clearAdaptiveDock(DOCK_ID);

    container.innerHTML = `
      <div class="cv-page">
        <section class="cv-hero">
          <div class="cv-hero-top">
            <div class="cv-hero-title-wrap">
              <h1 class="cv-hero-title">
                ${iconHtml('folder-kanban', 'hp-icon')}
                <span>ملفات القضايا الحية</span>
              </h1>
              <p class="cv-hero-sub">
                تجميع التقارير والأخبار والحقائق الموثّقة حول القضايا الممتدة في ملف واحد منظم.
              </p>
            </div>
            ${
              canManage
                ? `
                  <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-dsr-action="create-dossier">
                    ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                    <span>ملف جديد</span>
                  </button>
                `
                : ''
            }
          </div>
          <div class="cv-stats-strip" data-dsr-stats-host></div>
        </section>

        <section class="cv-controls">
          <div class="cv-search-wrap">
            <span class="cv-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
            <input
              id="dsr-search"
              type="search"
              class="cv-search-input"
              value="${escapeAttr(searchQuery)}"
              placeholder="بحث ذكي بعنوان القضية، القسم، المحافظة أو الوسم..."
              autocomplete="off"
            >
            <button
              type="button"
              class="cv-search-clear"
              data-dsr-action="clear-search"
              aria-label="مسح البحث"
              ${searchQuery ? '' : 'hidden'}
            >
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>
          <div class="cv-tabs" role="tablist" data-dsr-tabs-host></div>
        </section>

        <div data-dsr-list-host></div>
        <div class="cv-sheet-backdrop" data-dsr-sheet-backdrop hidden></div>
        <input type="file" id="dsr-cover-file" accept="image/*" hidden>
      </div>
    `;

    renderIcons(container);
    renderListBodyOnly();
    renderSheetUI();
  };

  // ===========================================================================
  // 5. رسم «استوديو ملف القضية» المستقل (الحقائق + الأدوات + المقالات المرتبطة)
  // ===========================================================================

  const renderDossierStudio = (dossier) => {
    currentMode = 'studio';

    if (!dossier) {
      if (isLoading) {
        container.innerHTML = `
          <div class="cv-studio">
            <div class="cv-skeleton"></div>
            <div class="cv-skeleton"></div>
          </div>
        `;
        return;
      }
      selectedDossierId = '';
      renderListShell();
      return;
    }

    const meta = getDossierStatusMeta(dossier.status);
    const linkedPosts = getPostsForDossier(dossier.id);
    const isBusy = Boolean(busyKey);

    container.innerHTML = `
      <div class="cv-studio">
        <div class="cv-studio-topbar">
          <button type="button" class="cv-back-btn" data-dsr-studio="back">
            ${iconHtml('arrow-right', 'hp-icon hp-icon-sm')}
            <span>ملفات القضايا</span>
          </button>

          <div class="cv-studio-flags">
            <span class="cv-glass-pill ${meta.pillClass}">
              ${iconHtml(meta.icon, 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(meta.label)}</span>
            </span>
            ${
              dossier.isPinned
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
              dossier.coverImageUrl
                ? `<img src="${escapeAttr(dossier.coverImageUrl)}" alt="${escapeAttr(dossier.title)}">`
                : `
                  <div class="cv-card-media-fallback">
                    ${iconHtml('folder-kanban', 'hp-icon hp-icon-lg')}
                    <span>ملف قضية — ${escapeHtml(dossier.sectionName)}</span>
                  </div>
                `
            }
          </div>

          <div class="cv-studio-head">
            <h1 class="cv-studio-title">${escapeHtml(dossier.title)}</h1>
            ${
              dossier.summary
                ? `<p class="cv-studio-summary">${escapeHtml(dossier.summary)}</p>`
                : ''
            }

            <div class="cv-meta-chips">
              <span class="cv-meta-chip">
                ${iconHtml('layers', 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(dossier.sectionName)}</span>
              </span>
              ${
                dossier.governorateName
                  ? `<span class="cv-meta-chip">${iconHtml(
                      'map-pin',
                      'hp-icon hp-icon-sm'
                    )}<span>${escapeHtml(dossier.governorateName)}</span></span>`
                  : ''
              }
              <span class="cv-meta-chip">
                ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
                <span>${linkedPosts.length} مادة مرتبطة</span>
              </span>
              <span class="cv-meta-chip">
                ${iconHtml('clock', 'hp-icon hp-icon-sm')}
                <span>تحديث: ${escapeHtml(
                  formatRelativeTimeAr(dossier.updatedAt || dossier.createdAt) || 'الآن'
                )}</span>
              </span>
            </div>

            ${
              dossier.tags.length > 0
                ? `
                  <div class="cv-tags-wrap">
                    ${dossier.tags
                      .map((t) => `<span class="cv-tag-chip">#${escapeHtml(t)}</span>`)
                      .join('')}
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
              <span>أدوات إدارة الملف</span>
            </h2>
          </div>

          <div class="cv-tools-grid">
            <button type="button" class="cv-tool-btn is-primary" data-dsr-studio="write-post">
              ${iconHtml('pen-tool', 'hp-icon')}
              <span>خبر جديد بالملف</span>
            </button>

            ${
              canManage
                ? `
                  <button type="button" class="cv-tool-btn" data-dsr-studio="link-posts">
                    ${iconHtml('link-2', 'hp-icon')}
                    <span>ربط مقال موجود</span>
                  </button>

                  <button type="button" class="cv-tool-btn" data-dsr-studio="edit">
                    ${iconHtml('pen-line', 'hp-icon')}
                    <span>تعديل البيانات</span>
                  </button>

                  <button type="button" class="cv-tool-btn ${
                    dossier.isPinned ? 'is-on' : ''
                  }" data-dsr-studio="toggle-pin" ${isBusy ? 'disabled' : ''}>
                    ${iconHtml('pin', 'hp-icon')}
                    <span>${dossier.isPinned ? 'مثبّت (إلغاء)' : 'تثبيت الملف'}</span>
                  </button>

                  <button type="button" class="cv-tool-btn ${
                    dossier.isFeatured ? 'is-on' : ''
                  }" data-dsr-studio="toggle-feature" ${isBusy ? 'disabled' : ''}>
                    ${iconHtml('sparkles', 'hp-icon')}
                    <span>${dossier.isFeatured ? 'مميّز (إلغاء)' : 'تمييز الملف'}</span>
                  </button>

                  <button type="button" class="cv-tool-btn ${
                    dossier.status === DOSSIER_STATUSES.ACTIVE ? 'is-warn' : 'is-success'
                  }" data-dsr-studio="cycle-status" ${isBusy ? 'disabled' : ''}>
                    ${iconHtml(
                      dossier.status === DOSSIER_STATUSES.CLOSED ? 'flame' : 'archive',
                      'hp-icon'
                    )}
                    <span>${
                      dossier.status === DOSSIER_STATUSES.ACTIVE
                        ? 'نقل للمتابعة'
                        : dossier.status === DOSSIER_STATUSES.MONITORING
                        ? 'إغلاق وأرشفة'
                        : 'إعادة تنشيط'
                    }</span>
                  </button>
                `
                : ''
            }

            <button type="button" class="cv-tool-btn" data-dsr-studio="copy-link">
              ${iconHtml('link', 'hp-icon')}
              <span>نسخ الرابط</span>
            </button>

            ${
              canDelete
                ? `
                  <button type="button" class="cv-tool-btn is-danger" data-dsr-studio="delete" ${
                    isBusy ? 'disabled' : ''
                  }>
                    ${iconHtml('trash-2', 'hp-icon')}
                    <span>حذف الملف</span>
                  </button>
                `
                : ''
            }
          </div>
        </section>

        ${
          dossier.keyFacts.length > 0
            ? `
              <section class="cv-panel">
                <div class="cv-panel-head">
                  <h2 class="cv-panel-title">
                    ${iconHtml('list-checks', 'hp-icon hp-icon-sm')}
                    <span>الحقائق والنقاط الرئيسية (${dossier.keyFacts.length})</span>
                  </h2>
                </div>
                <div class="cv-facts-list">
                  ${dossier.keyFacts
                    .map(
                      (fact, idx) => `
                        <div class="cv-fact-item">
                          <span class="cv-fact-num">${idx + 1}</span>
                          <span>${escapeHtml(fact)}</span>
                        </div>
                      `
                    )
                    .join('')}
                </div>
              </section>
            `
            : ''
        }

        <section class="cv-panel">
          <div class="cv-panel-head">
            <h2 class="cv-panel-title">
              ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
              <span>المقالات والتقارير المرتبطة (${linkedPosts.length})</span>
            </h2>
            ${
              canManage
                ? `
                  <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-dsr-studio="link-posts">
                    ${iconHtml('link-2', 'hp-icon hp-icon-sm')}
                    <span>ربط مقال</span>
                  </button>
                `
                : ''
            }
          </div>

          ${
            linkedPosts.length === 0
              ? `
                <div class="cv-empty" style="padding:22px 14px;">
                  <span class="cv-empty-icon">${iconHtml('newspaper', 'hp-icon')}</span>
                  <h3>لا توجد مقالات مرتبطة بهذا الملف بعد</h3>
                  <p>اربط منشورات سابقة أو ابدأ بكتابة خبر جديد ليظهر تلقائياً ضمن هذا الملف.</p>
                </div>
              `
              : `
                <div class="cv-linked-list">
                  ${linkedPosts
                    .map((p) => {
                      const stLabel = POST_STATUS_META?.[p.status]?.label || p.status;
                      return `
                        <div class="cv-linked-row">
                          <span class="cv-linked-thumb" data-dsr-open-post="${escapeAttr(p.id)}">
                            ${
                              p.coverImageUrl
                                ? `<img src="${escapeAttr(p.coverImageUrl)}" alt="" loading="lazy">`
                                : iconHtml('newspaper', 'hp-icon')
                            }
                          </span>
                          <div class="cv-linked-info" data-dsr-open-post="${escapeAttr(p.id)}">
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
                                  data-dsr-unlink-post="${escapeAttr(p.id)}"
                                  title="فك الارتباط من الملف"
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

        <div class="cv-sheet-backdrop" data-dsr-sheet-backdrop hidden></div>
        <input type="file" id="dsr-cover-file" accept="image/*" hidden>
      </div>
    `;

    renderIcons(container);
    syncDockForStudio(dossier);
    renderSheetUI();
  };

  // ===========================================================================
  // 6. النوافذ السفلية: إنشاء/تعديل ملف قضية + منتقي ربط المقالات
  // ===========================================================================

  const openFormSheet = (existing = null) => {
    editingDossierId = existing ? existing.id : '';
    formDraft = {
      title: existing?.title || '',
      summary: existing?.summary || '',
      keyFactsText: existing?.keyFacts?.join('\n') || '',
      sectionId: existing?.sectionId || sections[0]?.id || 'local',
      governorateId: existing?.governorateId || '',
      status: existing?.status || DOSSIER_STATUSES.ACTIVE,
      tagsText: existing?.tags?.join('، ') || '',
      coverImageUrl: existing?.coverImageUrl || '',
      coverImageKey: existing?.coverImageKey || '',
      isPinned: Boolean(existing?.isPinned),
      isFeatured: Boolean(existing?.isFeatured),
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
    const backdrop = container.querySelector('[data-dsr-sheet-backdrop]');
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
              ${iconHtml('folder-kanban', 'hp-icon hp-icon-sm')}
              <span>${editingDossierId ? 'تعديل ملف القضية' : 'إنشاء ملف قضية حي جديد'}</span>
            </span>
            <button type="button" class="cv-tl-act-btn" data-dsr-sheet-close aria-label="إغلاق">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="cv-sheet-body">
            <div class="cv-field">
              <label class="cv-label" for="dsr-f-title">عنوان ملف القضية *</label>
              <input id="dsr-f-title" type="text" class="cv-input" maxlength="140" value="${escapeAttr(
                formDraft.title
              )}" placeholder="مثال: ملف أزمة المياه في مديريات الحجرية">
            </div>

            <div class="cv-field">
              <label class="cv-label" for="dsr-f-summary">ملخص تعريفي للقضية</label>
              <textarea id="dsr-f-summary" class="cv-textarea" rows="2" placeholder="خلفية موجزة عن القضية وأهميتها...">${escapeHtml(
                formDraft.summary
              )}</textarea>
            </div>

            <div class="cv-field">
              <label class="cv-label" for="dsr-f-facts">الحقائق الرئيسية (كل سطر يمثّل نقطة مستقلة)</label>
              <textarea id="dsr-f-facts" class="cv-textarea" rows="3" placeholder="اكتب كل حقيقة في سطر مستقل...">${escapeHtml(
                formDraft.keyFactsText
              )}</textarea>
            </div>

            <div class="cv-two-cols">
              <div class="cv-field">
                <label class="cv-label" for="dsr-f-section">القسم</label>
                <select id="dsr-f-section" class="cv-select">${sectionOpts}</select>
              </div>
              <div class="cv-field">
                <label class="cv-label" for="dsr-f-gov">المحافظة (اختياري)</label>
                <select id="dsr-f-gov" class="cv-select">
                  <option value="">— غير محددة —</option>
                  ${govOpts}
                </select>
              </div>
            </div>

            <div class="cv-two-cols">
              <div class="cv-field">
                <label class="cv-label" for="dsr-f-status">حالة الملف</label>
                <select id="dsr-f-status" class="cv-select">
                  <option value="${DOSSIER_STATUSES.ACTIVE}" ${
        formDraft.status === DOSSIER_STATUSES.ACTIVE ? 'selected' : ''
      }>ملف نشط</option>
                  <option value="${DOSSIER_STATUSES.MONITORING}" ${
        formDraft.status === DOSSIER_STATUSES.MONITORING ? 'selected' : ''
      }>قيد المتابعة</option>
                  <option value="${DOSSIER_STATUSES.CLOSED}" ${
        formDraft.status === DOSSIER_STATUSES.CLOSED ? 'selected' : ''
      }>مغلق ومؤرشف</option>
                </select>
              </div>
              <div class="cv-field">
                <label class="cv-label" for="dsr-f-tags">الوسوم (مفصولة بفاصلة)</label>
                <input id="dsr-f-tags" type="text" class="cv-input" value="${escapeAttr(
                  formDraft.tagsText
                )}" placeholder="الحجرية، تعز، تحقيق">
              </div>
            </div>

            <div class="cv-field">
              <span class="cv-label">صورة غلاف الملف</span>
              ${
                formDraft.coverImageUrl
                  ? `
                    <div class="cv-media-preview">
                      <img src="${escapeAttr(formDraft.coverImageUrl)}" alt="">
                      <button type="button" class="cv-media-remove" data-dsr-form="clear-cover" aria-label="إزالة الصورة">
                        ${iconHtml('x', 'hp-icon hp-icon-sm')}
                      </button>
                    </div>
                  `
                  : ''
              }
              <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-dsr-form="pick-cover" ${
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
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-dsr-sheet-close>إلغاء</button>
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-dsr-form="submit" ${
              isUploadingCover ? 'disabled' : ''
            }>
              ${iconHtml('check', 'hp-icon hp-icon-sm')}
              <span>${editingDossierId ? 'حفظ التعديلات' : 'إنشاء الملف'}</span>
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
        .filter((p) => p.dossierId !== selectedDossierId)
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
              <span>ربط مقال بملف القضية</span>
            </span>
            <button type="button" class="cv-tl-act-btn" data-dsr-sheet-close aria-label="إغلاق">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="cv-sheet-body">
            <div class="cv-search-wrap">
              <span class="cv-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
              <input id="dsr-link-search" type="search" class="cv-search-input" value="${escapeAttr(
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
                            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-dsr-do-link="${escapeAttr(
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

  const openStudio = (dossierId) => {
    const found = dossiers.find((d) => d.id === dossierId);
    if (!found) return;
    savedScrollY = window.scrollY || 0;
    selectedDossierId = found.id;
    window.scrollTo(0, 0);
    renderDossierStudio(found);
  };

  const closeStudio = () => {
    selectedDossierId = '';
    clearAdaptiveDock(DOCK_ID);
    renderListShell();
    window.requestAnimationFrame(() => window.scrollTo(0, savedScrollY));
  };

  const handleWritePostInDossier = async (dossier) => {
    const payload = {
      dossierId: dossier.id,
      sectionId: dossier.sectionId,
      governorateId: dossier.governorateId,
      tags: dossier.tags,
      contextLabel: `ضمن ملف القضية: ${dossier.title}`,
    };
    if (typeof appState.setModuleHandoff === 'function') {
      appState.setModuleHandoff('notebook', payload);
    } else if (typeof appState.pushModuleHandoff === 'function') {
      appState.pushModuleHandoff('notebook', payload);
    }
    await navigateTo('notebook', { dossierId: dossier.id });
  };

  const runGuarded = async (key, btn, fn) => {
    if (busyKey) return;
    busyKey = key;
    if (btn instanceof HTMLButtonElement) setButtonBusy(btn, true);
    try {
      await fn();
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر تنفيذ الإجراء.', { type: 'error', duration: 4800 });
      }
    } finally {
      busyKey = '';
      if (!disposed && btn instanceof HTMLButtonElement) setButtonBusy(btn, false);
    }
  };

  // ===========================================================================
  // 8. الرسم المبدئي والاشتراك اللحظي في الملفات والمنشورات
  // ===========================================================================

  if (selectedDossierId) renderDossierStudio(null);
  else renderListShell();

  const unsubDossiers = subscribeDossiers({
    onData: (list) => {
      if (disposed) return;
      isLoading = false;
      loadError = '';
      dossiers = list;
      searchIndex.updateItems(dossiers);

      if (selectedDossierId) {
        const cur = getSelectedDossier();
        if (cur) renderDossierStudio(cur);
        else {
          selectedDossierId = '';
          renderListShell();
        }
      } else {
        renderListBodyOnly();
      }
    },
    onError: (err) => {
      if (disposed) return;
      isLoading = false;
      loadError = err?.message || 'تحقق من الاتصال وصلاحيات القراءة.';
      if (selectedDossierId) {
        selectedDossierId = '';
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
        const cur = getSelectedDossier();
        if (cur) renderDossierStudio(cur);
      } else if (currentMode === 'list') {
        renderListBodyOnly();
      }
    },
  });

  // ===========================================================================
  // 9. ربط أحداث الإدخال والملفات والنقر
  // ===========================================================================

  const onInput = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.id === 'dsr-search' && t instanceof HTMLInputElement) {
      searchQuery = t.value;
      renderListBodyOnly();
    } else if (t.id === 'dsr-link-search' && t instanceof HTMLInputElement) {
      linkSearchQuery = t.value;
      renderSheetUI();
      const inp = container.querySelector('#dsr-link-search');
      if (inp instanceof HTMLInputElement) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    } else if (formDraft) {
      if (t.id === 'dsr-f-title' && t instanceof HTMLInputElement) formDraft.title = t.value;
      else if (t.id === 'dsr-f-summary' && t instanceof HTMLTextAreaElement) formDraft.summary = t.value;
      else if (t.id === 'dsr-f-facts' && t instanceof HTMLTextAreaElement) formDraft.keyFactsText = t.value;
      else if (t.id === 'dsr-f-tags' && t instanceof HTMLInputElement) formDraft.tagsText = t.value;
    }
  };

  const onChange = async (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (formDraft) {
      if (t.id === 'dsr-f-section' && t instanceof HTMLSelectElement) formDraft.sectionId = t.value;
      else if (t.id === 'dsr-f-gov' && t instanceof HTMLSelectElement) formDraft.governorateId = t.value;
      else if (t.id === 'dsr-f-status' && t instanceof HTMLSelectElement) formDraft.status = t.value;
    }

    if (t.id === 'dsr-cover-file' && t instanceof HTMLInputElement) {
      const file = t.files?.[0];
      t.value = '';
      if (!file || !formDraft) return;

      isUploadingCover = true;
      renderSheetUI();
      try {
        const up = await uploadCoveragePhotoFile(file, { folder: 'dossiers/covers' });
        if (!disposed && formDraft) {
          formDraft.coverImageUrl = up.url;
          formDraft.coverImageKey = up.key || '';
          showToast('تم رفع غلاف ملف القضية بنجاح.', { type: 'success' });
        }
      } catch (err) {
        if (!disposed) showToast(err?.message || 'تعذّر رفع الصورة.', { type: 'error' });
      } finally {
        isUploadingCover = false;
        if (!disposed) renderSheetUI();
      }
    }
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    if (el.hasAttribute('data-dsr-sheet-backdrop') || el.closest('[data-dsr-sheet-close]')) {
      closeSheet();
      return;
    }

    const openCard = el.closest('[data-dsr-open]');
    if (openCard instanceof HTMLElement) {
      openStudio(openCard.getAttribute('data-dsr-open') || '');
      return;
    }

    const tabBtn = el.closest('[data-dsr-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const next = tabBtn.getAttribute('data-dsr-tab') || 'all';
      if (next !== activeTab) {
        activeTab = next;
        renderListBodyOnly();
      }
      return;
    }

    const listAct = el.closest('[data-dsr-action]');
    if (listAct instanceof HTMLButtonElement) {
      const act = listAct.getAttribute('data-dsr-action');
      if (act === 'create-dossier') openFormSheet(null);
      else if (act === 'clear-search') {
        searchQuery = '';
        const inp = container.querySelector('#dsr-search');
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

    const openPostEl = el.closest('[data-dsr-open-post]');
    if (openPostEl instanceof HTMLElement) {
      const pid = openPostEl.getAttribute('data-dsr-open-post') || '';
      if (pid) await navigateTo('posts', { postId: pid });
      return;
    }

    const unlinkBtn = el.closest('[data-dsr-unlink-post]');
    if (unlinkBtn instanceof HTMLButtonElement) {
      const pid = unlinkBtn.getAttribute('data-dsr-unlink-post') || '';
      if (!pid) return;
      await runGuarded('unlink', unlinkBtn, async () => {
        await unlinkPostFromDossier(pid);
        showToast('تم فك ارتباط المقال من الملف.', { type: 'info' });
      });
      return;
    }

    const linkBtn = el.closest('[data-dsr-do-link]');
    if (linkBtn instanceof HTMLButtonElement) {
      const pid = linkBtn.getAttribute('data-dsr-do-link') || '';
      if (!pid || !selectedDossierId) return;
      await runGuarded('link', linkBtn, async () => {
        await linkPostToDossier(pid, selectedDossierId);
        showToast('تم ربط المقال بملف القضية بنجاح.', { type: 'success' });
        renderSheetUI();
      });
      return;
    }

    const formBtn = el.closest('[data-dsr-form]');
    if (formBtn instanceof HTMLButtonElement && formDraft) {
      const op = formBtn.getAttribute('data-dsr-form');
      if (op === 'pick-cover') {
        container.querySelector('#dsr-cover-file')?.click();
      } else if (op === 'clear-cover') {
        formDraft.coverImageUrl = '';
        formDraft.coverImageKey = '';
        renderSheetUI();
      } else if (op === 'submit') {
        await runGuarded('save-dossier', formBtn, async () => {
          const res = await saveDossier(
            {
              title: formDraft.title,
              summary: formDraft.summary,
              keyFacts: formDraft.keyFactsText,
              sectionId: formDraft.sectionId,
              governorateId: formDraft.governorateId,
              status: formDraft.status,
              tags: formDraft.tagsText,
              coverImageUrl: formDraft.coverImageUrl,
              coverImageKey: formDraft.coverImageKey,
              isPinned: formDraft.isPinned,
              isFeatured: formDraft.isFeatured,
            },
            { dossierId: editingDossierId }
          );
          if (!disposed) {
            closeSheet();
            showToast(
              editingDossierId ? 'تم تحديث ملف القضية.' : 'تم إنشاء ملف القضية بنجاح.',
              { type: 'success' }
            );
            if (!editingDossierId && res.id) {
              selectedDossierId = res.id;
            }
          }
        });
      }
      return;
    }

    const studioBtn = el.closest('[data-dsr-studio]');
    if (studioBtn instanceof HTMLButtonElement) {
      const op = studioBtn.getAttribute('data-dsr-studio');
      const cur = getSelectedDossier();
      if (op === 'back') {
        closeStudio();
        return;
      }
      if (!cur) return;

      if (op === 'write-post') {
        await handleWritePostInDossier(cur);
      } else if (op === 'link-posts') {
        openLinkPostsSheet();
      } else if (op === 'edit') {
        openFormSheet(cur);
      } else if (op === 'copy-link') {
        await copyToClipboard(buildPublicDossierUrl(cur), 'تم نسخ رابط ملف القضية.');
      } else if (op === 'toggle-pin') {
        await runGuarded('pin', studioBtn, async () => {
          await updateDossierFlags(cur.id, { isPinned: !cur.isPinned });
          showToast(!cur.isPinned ? 'تم تثبيت ملف القضية.' : 'تم إلغاء التثبيت.', {
            type: 'success',
          });
        });
      } else if (op === 'toggle-feature') {
        await runGuarded('feature', studioBtn, async () => {
          await updateDossierFlags(cur.id, { isFeatured: !cur.isFeatured });
          showToast(!cur.isFeatured ? 'تم تمييز ملف القضية.' : 'تم إلغاء التمييز.', {
            type: 'success',
          });
        });
      } else if (op === 'cycle-status') {
        const nextStatus =
          cur.status === DOSSIER_STATUSES.ACTIVE
            ? DOSSIER_STATUSES.MONITORING
            : cur.status === DOSSIER_STATUSES.MONITORING
            ? DOSSIER_STATUSES.CLOSED
            : DOSSIER_STATUSES.ACTIVE;
        await runGuarded('status', studioBtn, async () => {
          await updateDossierFlags(cur.id, { status: nextStatus });
          showToast(`تم تغيير حالة الملف إلى «${getDossierStatusMeta(nextStatus).label}».`, {
            type: 'success',
          });
        });
      } else if (op === 'delete') {
        const ok = await confirmModal({
          title: 'حذف ملف القضية نهائياً',
          icon: 'trash-2',
          tone: 'danger',
          message: `سيتم حذف ملف «${cur.title}» نهائياً (ستبقى المقالات المرتبطة محفوظة في المنشورات). هل أنت متأكد؟`,
          confirmText: 'حذف نهائي',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        await runGuarded('delete', studioBtn, async () => {
          await deleteDossierById(cur.id);
          showToast('تم حذف ملف القضية.', { type: 'info' });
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
    if (typeof unsubDossiers === 'function') unsubDossiers();
    if (typeof unsubPosts === 'function') unsubPosts();
    clearAdaptiveDock(DOCK_ID);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderDossiersView;

// === END OF js/views/dossiers/dossiers.js ===
