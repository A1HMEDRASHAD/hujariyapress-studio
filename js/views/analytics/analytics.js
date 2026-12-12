// =============================================================================
// شاشة «الإحصائيات والتقارير التحريرية» — استوديو حجرية برس (Hujariya Press)
// متوافقة مع قواعد Firestore: analytics_daily + تجميع حي من posts
// مؤشرات KPI + أعمدة يومية تفاعلية + توزيع الأقسام والكتّاب + نسخ ملخص تنفيذي
// هوية نهارية زجاجية عصرية (One UI + Liquid Glass) — صفر إيموجي — Lucide فقط
// =============================================================================

import { navigateTo } from '../../core/router.js';
import {
  getState,
  hasPermission,
  isAdmin,
  isDeveloper,
} from '../../core/state.js';
import {
  copyToClipboard,
  escapeAttr,
  escapeHtml,
  iconHtml,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import { loadEditorialAnalytics } from '../../services/system-service.js';

// =============================================================================
// 1. تحميل التنسيقات وأدوات تنسيق الأرقام والتواريخ
// =============================================================================

function ensureSystemStylesheet() {
  if (document.getElementById('hp-system-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-system-css';
  link.rel = 'stylesheet';
  link.href = './css/system.css';
  document.head.appendChild(link);
}

function canViewAnalyticsDashboard(state = getState()) {
  return (
    isDeveloper(state) ||
    isAdmin(state) ||
    hasPermission('canViewAnalytics', state)
  );
}

function formatNum(value) {
  const n = Math.max(0, Number(value) || 0);
  try {
    return n.toLocaleString('en-US');
  } catch {
    return String(n);
  }
}

function formatCompactNum(value) {
  const n = Math.max(0, Number(value) || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

function formatDayShort(dayId = '') {
  const clean = String(dayId || '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    return `${match[3]}/${match[2]}`;
  }
  return clean.slice(-5) || '—';
}

function calcPct(part, total) {
  const t = Number(total) || 0;
  if (t <= 0) return 0;
  return Math.min(100, Math.round(((Number(part) || 0) / t) * 100));
}

function buildExecutiveReportText(data) {
  const s = data?.summary || {};
  const topSec = (data?.sectionsBreakdown || []).slice(0, 3);
  const topAuth = (data?.authorsBreakdown || []).slice(0, 3);
  const todayStr = new Date().toLocaleDateString('ar-YE', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const lines = [
    `التقرير التحريري — حجرية برس (${todayStr})`,
    `• إجمالي المشاهدات المسجّلة: ${formatNum(s.totalViews)}`,
    `• إجمالي المواد: ${formatNum(s.totalPosts)} (منشور: ${formatNum(s.published)} | مراجعة: ${formatNum(s.review)} | مجدول: ${formatNum(s.scheduled)} | مسودات: ${formatNum(s.draft)})`,
    `• المنشور خلال آخر 7 أيام: ${formatNum(s.last7DaysPublished)} مادة`,
    `• الأخبار العاجلة: ${formatNum(s.breaking)}`,
  ];

  if (topSec.length > 0) {
    lines.push(
      `• أنشط الأقسام: ${topSec.map((x) => `${x.name} (${x.count})`).join('، ')}`
    );
  }

  if (topAuth.length > 0) {
    lines.push(
      `• أبرز الكتّاب نشراً: ${topAuth
        .map((x) => `${x.name} (${x.published}/${x.total})`)
        .join('، ')}`
    );
  }

  return lines.join('\n');
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «الإحصائيات والتقارير التحريرية»
// =============================================================================

export async function renderAnalyticsView(container) {
  if (!container) return () => {};
  ensureSystemStylesheet();

  if (!canViewAnalyticsDashboard(getState())) {
    container.innerHTML = `
      <div class="sys-page">
        <div class="sys-empty">
          <span class="sys-empty-icon">${iconHtml('bar-chart-3', 'hp-icon hp-icon-lg')}</span>
          <h3>لوحة الإحصائيات محصورة بالمخوّلين</h3>
          <p>لا يملك حسابك حالياً صلاحية الاطلاع على إحصائيات القراءة والأداء التحريري.</p>
          <button type="button" class="sys-btn is-primary" data-an-goto="dashboard">
            ${iconHtml('home', 'hp-icon hp-icon-sm')}
            <span>العودة لغرفة الأخبار</span>
          </button>
        </div>
      </div>
    `;
    renderIcons(container);
    const onDenied = (ev) => {
      if (ev.target instanceof Element && ev.target.closest('[data-an-goto]')) {
        navigateTo('dashboard');
      }
    };
    container.addEventListener('click', onDenied);
    return () => container.removeEventListener('click', onDenied);
  }

  let disposed = false;
  let isLoading = true;
  let loadError = '';
  let analyticsData = null;
  let lastUpdatedAt = null;

  let dayRange = 14; // 7 | 14 | 30
  let activeMetric = 'views'; // 'views' | 'uniqueVisitors' | 'postsPublished'

  const fetchAnalytics = async (btn = null) => {
    isLoading = !analyticsData;
    loadError = '';
    if (btn instanceof HTMLButtonElement) setButtonBusy(btn, true, 'جارٍ التحديث...');
    if (isLoading) renderBodyOnly();

    try {
      const result = await loadEditorialAnalytics();
      if (disposed) return;
      analyticsData = result;
      lastUpdatedAt = new Date();
    } catch (err) {
      if (!disposed) {
        loadError = err?.message || 'تعذّر تحميل بيانات الإحصائيات من السحابة.';
      }
    } finally {
      isLoading = false;
      if (!disposed) {
        if (btn instanceof HTMLButtonElement) setButtonBusy(btn, false);
        renderBodyOnly();
      }
    }
  };

  // ===========================================================================
  // 3. بناء أقسام اللوحة (KPIs + خط الإنتاج + الرسم اليومي + الأقسام والكتّاب)
  // ===========================================================================

  const buildKpisHtml = (s) => {
    const pendingTotal = (s.review || 0) + (s.scheduled || 0);
    const publishRate = calcPct(s.published, s.totalPosts);

    return `
      <section class="sys-kpi-grid">
        <article class="sys-kpi-card">
          <div class="sys-kpi-head">
            <span class="sys-kpi-icon">${iconHtml('eye', 'hp-icon hp-icon-sm')}</span>
            <span class="sys-badge is-info">قراءات</span>
          </div>
          <div class="sys-kpi-num">${escapeHtml(formatNum(s.totalViews))}</div>
          <div class="sys-kpi-label">إجمالي المشاهدات المسجّلة</div>
        </article>

        <article class="sys-kpi-card">
          <div class="sys-kpi-head">
            <span class="sys-kpi-icon">${iconHtml('check-circle-2', 'hp-icon hp-icon-sm')}</span>
            <span class="sys-badge is-success">+${escapeHtml(formatNum(s.last7DaysPublished))} أسبوعياً</span>
          </div>
          <div class="sys-kpi-num">${escapeHtml(formatNum(s.published))}</div>
          <div class="sys-kpi-label">منشورات معتمدة (${publishRate}%)</div>
        </article>

        <article class="sys-kpi-card">
          <div class="sys-kpi-head">
            <span class="sys-kpi-icon">${iconHtml('clock', 'hp-icon hp-icon-sm')}</span>
            <span class="sys-badge ${s.review > 0 ? 'is-warn' : 'is-neutral'}">${escapeHtml(
              formatNum(s.review)
            )} مراجعة</span>
          </div>
          <div class="sys-kpi-num">${escapeHtml(formatNum(pendingTotal))}</div>
          <div class="sys-kpi-label">بانتظار الاعتماد والجدولة</div>
        </article>

        <article class="sys-kpi-card">
          <div class="sys-kpi-head">
            <span class="sys-kpi-icon">${iconHtml('zap', 'hp-icon hp-icon-sm')}</span>
            <span class="sys-badge is-danger">عاجل</span>
          </div>
          <div class="sys-kpi-num">${escapeHtml(formatNum(s.breaking))}</div>
          <div class="sys-kpi-label">من أصل ${escapeHtml(formatNum(s.totalPosts))} مادة</div>
        </article>
      </section>
    `;
  };

  const buildPipelineHtml = (s) => {
    const total = Math.max(1, Number(s.totalPosts) || 0);
    const rows = [
      { label: 'منشور للجمهور', count: s.published || 0, tone: 'is-success' },
      { label: 'في غرفة المراجعة', count: s.review || 0, tone: 'is-warn' },
      { label: 'مجدول للنشر التلقائي', count: s.scheduled || 0, tone: 'is-info' },
      { label: 'مسودات قيد الكتابة', count: s.draft || 0, tone: 'is-neutral' },
    ];

    return `
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('git-branch', 'hp-icon hp-icon-sm')}
              <span>توزيع حالات المحتوى التحريري</span>
            </h2>
            <p class="sys-panel-sub">نظرة سريعة على تدفق المواد بين المسودات وغرفة المراجعة والنشر المباشر.</p>
          </div>
          <button type="button" class="sys-btn is-sm is-soft" data-an-goto="posts">
            ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
            <span>إدارة المنشورات</span>
          </button>
        </div>

        <div class="sys-rank-list">
          ${rows
            .map((r) => {
              const pct = calcPct(r.count, total);
              return `
                <div class="sys-rank-row">
                  <div class="sys-rank-head">
                    <span>${escapeHtml(r.label)}</span>
                    <span class="sys-badge ${r.tone}">${escapeHtml(formatNum(r.count))} (${pct}%)</span>
                  </div>
                  <div class="sys-rank-track">
                    <div class="sys-rank-fill" style="width:${pct}%;"></div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>
    `;
  };

  const buildDailyChartHtml = (dailyList = []) => {
    const sliced = dailyList.slice(-dayRange);
    const metricLabels = {
      views: 'المشاهدات اليومية',
      uniqueVisitors: 'الزوار الفريدون',
      postsPublished: 'المنشورات اليومية',
    };

    const maxVal = Math.max(
      1,
      ...sliced.map((item) => Math.max(0, Number(item[activeMetric]) || 0))
    );
    const periodSum = sliced.reduce(
      (acc, item) => acc + Math.max(0, Number(item[activeMetric]) || 0),
      0
    );

    return `
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('trending-up', 'hp-icon hp-icon-sm')}
              <span>الأداء اليومي (${escapeHtml(metricLabels[activeMetric] || 'المشاهدات')})</span>
            </h2>
            <p class="sys-panel-sub">
              ${
                sliced.length > 0
                  ? `إجمالي الفترة المختارة (${sliced.length} يوم): ${formatNum(periodSum)}`
                  : 'تُسجَّل اللقطات اليومية هنا تلقائياً عند تفعيل عدّاد الزيارات على الموقع العام.'
              }
            </p>
          </div>

          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${[7, 14, 30]
              .map(
                (r) => `
                  <button
                    type="button"
                    class="sys-btn is-sm ${dayRange === r ? 'is-primary' : ''}"
                    data-an-range="${r}"
                  >
                    ${r} يوم
                  </button>
                `
              )
              .join('')}
          </div>
        </div>

        <div class="sys-tabs" role="tablist">
          <button
            type="button"
            class="sys-tab ${activeMetric === 'views' ? 'is-active' : ''}"
            data-an-metric="views"
          >
            ${iconHtml('eye', 'hp-icon hp-icon-sm')}
            <span>المشاهدات</span>
          </button>
          <button
            type="button"
            class="sys-tab ${activeMetric === 'uniqueVisitors' ? 'is-active' : ''}"
            data-an-metric="uniqueVisitors"
          >
            ${iconHtml('users', 'hp-icon hp-icon-sm')}
            <span>الزوار</span>
          </button>
          <button
            type="button"
            class="sys-tab ${activeMetric === 'postsPublished' ? 'is-active' : ''}"
            data-an-metric="postsPublished"
          >
            ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
            <span>النشر اليومي</span>
          </button>
        </div>

        ${
          sliced.length === 0
            ? `
              <div class="sys-empty" style="padding:24px 14px;">
                <span class="sys-empty-icon">${iconHtml('activity', 'hp-icon')}</span>
                <h3>لا توجد سجلات يومية في analytics_daily بعد</h3>
                <p>مؤشرات المنشورات والأقسام والكتّاب تعمل لحظياً بالأسفل، وسيظهر الرسم اليومي فور تسجيل أول زيارات للموقع العام.</p>
              </div>
            `
            : `
              <div class="sys-chart-bars" role="img" aria-label="${escapeAttr(
                metricLabels[activeMetric] || 'الأداء اليومي'
              )}">
                ${sliced
                  .map((item) => {
                    const val = Math.max(0, Number(item[activeMetric]) || 0);
                    const pct = Math.max(6, Math.round((val / maxVal) * 100));
                    return `
                      <div class="sys-bar-col" title="${escapeAttr(
                        `${item.dayId}: ${formatNum(val)}`
                      )}">
                        <span class="sys-bar-val">${escapeHtml(formatCompactNum(val))}</span>
                        <div class="sys-bar-fill" style="height:${pct}%;"></div>
                        <span class="sys-bar-lbl">${escapeHtml(formatDayShort(item.dayId))}</span>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </section>
    `;
  };

  const buildBreakdownsHtml = (sections = [], authors = []) => {
    const maxSec = Math.max(1, ...sections.map((x) => Number(x.count) || 0));
    const maxAuth = Math.max(1, ...authors.map((x) => Number(x.total) || 0));

    return `
      <div class="sys-two-cols">
        <section class="sys-panel">
          <div class="sys-panel-head">
            <h2 class="sys-panel-title">
              ${iconHtml('layers', 'hp-icon hp-icon-sm')}
              <span>توزيع المواد حسب الأقسام</span>
            </h2>
          </div>

          ${
            sections.length === 0
              ? '<p class="sys-panel-sub">لا توجد منشورات مصنّفة في الأقسام حتى الآن.</p>'
              : `
                <div class="sys-rank-list">
                  ${sections
                    .map((sec) => {
                      const pct = Math.max(8, Math.round((sec.count / maxSec) * 100));
                      return `
                        <div class="sys-rank-row">
                          <div class="sys-rank-head">
                            <span>${escapeHtml(sec.name)}</span>
                            <span class="sys-badge">${escapeHtml(formatNum(sec.count))} مادة</span>
                          </div>
                          <div class="sys-rank-track">
                            <div class="sys-rank-fill" style="width:${pct}%;"></div>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              `
          }
        </section>

        <section class="sys-panel">
          <div class="sys-panel-head">
            <h2 class="sys-panel-title">
              ${iconHtml('award', 'hp-icon hp-icon-sm')}
              <span>نشاط الكتّاب والمراسلين</span>
            </h2>
          </div>

          ${
            authors.length === 0
              ? '<p class="sys-panel-sub">لا توجد بيانات إنتاجية للكتّاب حتى الآن.</p>'
              : `
                <div class="sys-rank-list">
                  ${authors
                    .map((a) => {
                      const pct = Math.max(8, Math.round((a.total / maxAuth) * 100));
                      return `
                        <div class="sys-rank-row">
                          <div class="sys-rank-head">
                            <span>${escapeHtml(a.name)}</span>
                            <span class="sys-badge is-success">
                              ${escapeHtml(formatNum(a.published))} منشور / ${escapeHtml(
                                formatNum(a.total)
                              )}
                            </span>
                          </div>
                          <div class="sys-rank-track">
                            <div class="sys-rank-fill" style="width:${pct}%;"></div>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              `
          }
        </section>
      </div>
    `;
  };

  const renderBodyOnly = () => {
    const host = container.querySelector('[data-an-body-host]');
    const stamp = container.querySelector('[data-an-updated]');
    if (!host) return;

    if (stamp) {
      stamp.textContent = lastUpdatedAt
        ? `آخر تحديث: ${lastUpdatedAt.toLocaleTimeString('ar-YE', {
            hour: '2-digit',
            minute: '2-digit',
          })}`
        : 'مزامنة حية مع قاعدة المنشورات والإحصائيات اليومية';
    }

    if (isLoading) {
      host.innerHTML = `
        <div class="sys-kpi-grid">
          <div class="sys-skeleton" style="height:106px;"></div>
          <div class="sys-skeleton" style="height:106px;"></div>
          <div class="sys-skeleton" style="height:106px;"></div>
          <div class="sys-skeleton" style="height:106px;"></div>
        </div>
        <div class="sys-skeleton" style="height:190px;"></div>
      `;
      return;
    }

    if (loadError) {
      host.innerHTML = `
        <div class="sys-empty">
          <span class="sys-empty-icon">${iconHtml('wifi-off', 'hp-icon hp-icon-lg')}</span>
          <h3>تعذّر تحميل الإحصائيات</h3>
          <p>${escapeHtml(loadError)}</p>
          <button type="button" class="sys-btn is-primary" data-an-action="refresh">
            ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
            <span>إعادة المحاولة</span>
          </button>
        </div>
      `;
      renderIcons(host);
      return;
    }

    const data = analyticsData || {
      summary: {},
      daily: [],
      sectionsBreakdown: [],
      authorsBreakdown: [],
    };

    host.innerHTML = [
      buildKpisHtml(data.summary),
      buildDailyChartHtml(data.daily),
      buildPipelineHtml(data.summary),
      buildBreakdownsHtml(data.sectionsBreakdown, data.authorsBreakdown),
    ].join('');

    renderIcons(host);
  };

  // ===========================================================================
  // 4. بناء الهيكل العام وربط الأحداث
  // ===========================================================================

  container.innerHTML = `
    <div class="sys-page">
      <section class="sys-hero">
        <div class="sys-hero-top">
          <div class="sys-hero-title-wrap">
            <h1 class="sys-hero-title">
              <span class="sys-hero-icon">${iconHtml('bar-chart-3', 'hp-icon')}</span>
              <span>الإحصائيات والتقارير التحريرية</span>
            </h1>
            <p class="sys-hero-sub" data-an-updated>
              مزامنة حية مع قاعدة المنشورات والإحصائيات اليومية
            </p>
          </div>

          <div class="sys-hero-actions">
            <button type="button" class="sys-btn is-sm is-soft" data-an-action="copy-report">
              ${iconHtml('copy', 'hp-icon hp-icon-sm')}
              <span>نسخ الملخص</span>
            </button>
            <button type="button" class="sys-btn is-sm is-primary" data-an-action="refresh">
              ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
              <span>تحديث</span>
            </button>
          </div>
        </div>
      </section>

      <div style="display:flex;flex-direction:column;gap:14px;" data-an-body-host></div>
    </div>
  `;

  renderIcons(container);
  fetchAnalytics();

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    const gotoBtn = el.closest('[data-an-goto]');
    if (gotoBtn instanceof HTMLElement) {
      const route = gotoBtn.getAttribute('data-an-goto');
      if (route) await navigateTo(route);
      return;
    }

    const rangeBtn = el.closest('[data-an-range]');
    if (rangeBtn instanceof HTMLButtonElement) {
      const next = Number(rangeBtn.getAttribute('data-an-range')) || 14;
      if (next !== dayRange) {
        dayRange = next;
        renderBodyOnly();
      }
      return;
    }

    const metricBtn = el.closest('[data-an-metric]');
    if (metricBtn instanceof HTMLButtonElement) {
      const next = metricBtn.getAttribute('data-an-metric') || 'views';
      if (next !== activeMetric) {
        activeMetric = next;
        renderBodyOnly();
      }
      return;
    }

    const actBtn = el.closest('[data-an-action]');
    if (actBtn instanceof HTMLButtonElement) {
      const act = actBtn.getAttribute('data-an-action');
      if (act === 'refresh') {
        await fetchAnalytics(actBtn);
      } else if (act === 'copy-report') {
        if (!analyticsData) {
          showToast('انتظر اكتمال تحميل البيانات أولاً.', { type: 'warning' });
          return;
        }
        await copyToClipboard(
          buildExecutiveReportText(analyticsData),
          'تم نسخ ملخص التقرير التحريري لإرساله للإدارة.'
        );
      }
    }
  };

  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    container.removeEventListener('click', onClick);
  };
}

export default renderAnalyticsView;

// === END OF js/views/analytics/analytics.js ===
