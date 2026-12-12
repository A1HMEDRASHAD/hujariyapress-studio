// =============================================================================
// شاشة «مركز المطور وإعدادات المنظومة» — استوديو حجرية برس (Hujariya Press)
// 6 تبويبات: الهوية والشعارات + مكتبة القوالب وإخفاء الافتراضي + الأقسام
//            + الخطوط العربية (رفع محلي مباشر إلى R2 + معاينة حية)
//            + الطوارئ والإعلانات + النطاقات و VAPID والمراسلات
// هوية نهارية زجاجية عصرية (One UI + Liquid Glass) — صفر إيموجي — Lucide فقط
// =============================================================================

import { openDiagnostics } from '../../core/diagnostics.js';
import { navigateTo } from '../../core/router.js';
import {
  getState,
  isActualDeveloper,
  isDeveloper,
  isJournalistPreviewActive,
  setPreviewAsJournalist,
} from '../../core/state.js';
import {
  confirmModal,
  copyToClipboard,
  escapeAttr,
  escapeHtml,
  iconHtml,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import {
  EMERGENCY_THEMES,
  deleteUploadedFontAsset,
  injectCustomFontsIntoDocument,
  loadAllSystemSettings,
  saveAdsSettings,
  saveBrandingSettings,
  saveEmergencySettings,
  saveFontsSettings,
  savePublicSiteAndFlags,
  saveSectionsSettings,
  uploadSystemFontFile,
  uploadSystemImageFile,
} from '../../services/system-service.js';
import {
  BUILTIN_TEMPLATES,
  deleteCustomTemplate,
  listStudioTemplates,
} from '../../services/templates-service.js';

// خطوط عربية صحفية جاهزة للإضافة بلمسة واحدة من Google Fonts
const QUICK_ARABIC_FONT_PRESETS = Object.freeze([
  {
    name: 'Cairo',
    label: 'القاهرة (عصري متوازن)',
    url: 'https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;800&display=swap',
  },
  {
    name: 'Tajawal',
    label: 'تجوال (ناعم وصحفي)',
    url: 'https://fonts.googleapis.com/css2?family=Tajawal:wght@500;700;800&display=swap',
  },
  {
    name: 'IBM Plex Sans Arabic',
    label: 'آي بي إم عربي (احترافي)',
    url: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@500;700&display=swap',
  },
  {
    name: 'Changa',
    label: 'تشانجا (عناوين عاجلة عريضة)',
    url: 'https://fonts.googleapis.com/css2?family=Changa:wght@600;700;800&display=swap',
  },
  {
    name: 'Amiri',
    label: 'الأميري (كلاسيكي للمقالات)',
    url: 'https://fonts.googleapis.com/css2?family=Amiri:wght@700&display=swap',
  },
]);

const SECTION_ICON_OPTIONS = Object.freeze([
  { id: 'newspaper', label: 'أخبار' },
  { id: 'map-pin', label: 'محلي / ميداني' },
  { id: 'globe', label: 'دولي وعام' },
  { id: 'landmark', label: 'سياسة' },
  { id: 'trending-up', label: 'اقتصاد' },
  { id: 'users', label: 'مجتمع' },
  { id: 'book-open', label: 'ثقافة ومقالات' },
  { id: 'trophy', label: 'رياضة' },
  { id: 'cpu', label: 'تقنية' },
  { id: 'folder', label: 'قسم عام' },
]);

// =============================================================================
// 1. تحميل ورقة التنسيقات وأدوات مساعدة
// =============================================================================

function ensureSystemStylesheet() {
  if (document.getElementById('hp-system-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-system-css';
  link.rel = 'stylesheet';
  link.href = './css/system.css';
  document.head.appendChild(link);
}

function getEmergencyColor(themeId) {
  const found = EMERGENCY_THEMES.find((t) => t.id === themeId);
  return found ? found.color : '#dc2626';
}

function formatFontSizeLabel(bytes = 0) {
  const num = Number(bytes) || 0;
  if (num <= 0) return '';
  if (num < 1024 * 1024) return `${Math.max(1, Math.round(num / 1024))} ك.ب`;
  return `${(num / (1024 * 1024)).toFixed(1)} م.ب`;
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «مركز المطور»
// =============================================================================

export async function renderDeveloperView(container, params = {}) {
  if (!container) return () => {};
  ensureSystemStylesheet();

  const initState = getState();
  const actualDev = isActualDeveloper(initState);
  const previewMode = isJournalistPreviewActive(initState);

  if (!isDeveloper(initState)) {
    container.innerHTML = `
      <div class="sys-page">
        <div class="sys-empty">
          <span class="sys-empty-icon">${iconHtml('terminal', 'hp-icon hp-icon-lg')}</span>
          <h3>مركز المطور محصور بمطور المنصة</h3>
          <p>${
            actualDev && previewMode
              ? 'أنت حالياً في وضع «معاينة الصحفي»؛ أنهِ المعاينة للعودة فوراً إلى مركز المطور.'
              : 'هذا القسم مخصّص لضبط الهوية ومكتبة القوالب وإعدادات المنظومة العليا.'
          }</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${
              actualDev && previewMode
                ? `<button type="button" class="sys-btn is-primary" data-dev-exit-preview>${iconHtml(
                    'eye-off',
                    'hp-icon hp-icon-sm'
                  )}<span>إنهاء معاينة الصحفي</span></button>`
                : ''
            }
            <button type="button" class="sys-btn is-soft" data-dev-goto="dashboard">
              ${iconHtml('home', 'hp-icon hp-icon-sm')}
              <span>العودة لغرفة الأخبار</span>
            </button>
          </div>
        </div>
      </div>
    `;
    renderIcons(container);

    const onDeniedClick = (ev) => {
      const el = ev.target instanceof Element ? ev.target : null;
      if (!el) return;
      if (el.closest('[data-dev-exit-preview]')) {
        setPreviewAsJournalist(false);
      } else if (el.closest('[data-dev-goto]')) {
        navigateTo('dashboard');
      }
    };
    container.addEventListener('click', onDeniedClick);
    return () => container.removeEventListener('click', onDeniedClick);
  }

  let disposed = false;
  let isLoading = true;
  let loadError = '';
  let busyKey = '';
  let activeUploadTarget = ''; // 'squareLogoUrl' | 'horizontalLogoUrl' | 'publicLogoUrl'

  const validTabs = new Set(['branding', 'templates', 'sections', 'fonts', 'emergency', 'system']);
  let activeTab = validTabs.has(params?.tab) ? params.tab : 'branding';

  // مسودات الإعدادات السحابية
  let draft = {
    branding: {
      studioName: 'استوديو حجرية برس',
      logoMode: 'square',
      squareLogoUrl: './assets/icons/studio-icon.svg',
      horizontalLogoUrl: '',
      publicLogoUrl: '',
      publicBrandName: 'حجرية برس',
      templateBrandTagline: '',
    },
    templatesPolicy: {
      cloudOnly: false,
      hiddenBuiltinIds: [],
    },
    sections: [],
    fonts: [],
    emergency: {
      active: false,
      themeId: 'crimson-alert',
      title: 'حالة طوارئ تحريرية',
      message: '',
    },
    ads: {
      enabled: false,
      headerSlotEnabled: false,
      articleSlotEnabled: false,
      sponsorBadgeText: 'محتوى إعلاني',
      contactWhatsApp: '',
    },
    system: {
      publicOrigin: 'https://hujariyapress.rawi-ye.com',
      studioOrigin: typeof window !== 'undefined' ? window.location.origin : '',
      vapidPublicKey: '',
      secretChatEnabled: true,
      maintenanceMode: false,
    },
  };

  let cloudTemplates = [];
  let newSecDraft = { name: '', id: '', icon: 'newspaper' };
  let fontUploadLabel = '';
  let newFontDraft = { name: '', label: '', url: '' };

  // ===========================================================================
  // 3. تحميل كافة الإعدادات السحابية وقائمة القوالب بالتوازي
  // ===========================================================================

  const hydrateData = async () => {
    isLoading = true;
    loadError = '';
    renderActivePanelOnly();

    try {
      const [settings, allTpls] = await Promise.all([
        loadAllSystemSettings(),
        listStudioTemplates().catch(() => []),
      ]);
      if (disposed) return;

      draft = {
        branding: { ...draft.branding, ...(settings.branding || {}) },
        templatesPolicy: {
          cloudOnly: Boolean(settings.templatesPolicy?.cloudOnly),
          hiddenBuiltinIds: Array.isArray(settings.templatesPolicy?.hiddenBuiltinIds)
            ? [...settings.templatesPolicy.hiddenBuiltinIds]
            : [],
        },
        sections: Array.isArray(settings.sections)
          ? settings.sections.map((s) => ({ ...s }))
          : [],
        fonts: Array.isArray(settings.fonts) ? settings.fonts.map((f) => ({ ...f })) : [],
        emergency: { ...draft.emergency, ...(settings.emergency || {}) },
        ads: { ...draft.ads, ...(settings.ads || {}) },
        system: {
          publicOrigin: settings.domains?.publicOrigin || draft.system.publicOrigin,
          studioOrigin: settings.domains?.studioOrigin || draft.system.studioOrigin,
          vapidPublicKey: settings.push?.vapidPublicKey || '',
          secretChatEnabled: settings.systemFlags?.secretChatEnabled !== false,
          maintenanceMode: Boolean(settings.systemFlags?.maintenanceMode),
        },
      };

      cloudTemplates = Array.isArray(allTpls)
        ? allTpls.filter((t) => t && t.source === 'custom')
        : [];
    } catch (err) {
      if (!disposed) {
        loadError = err?.message || 'تعذّر جلب إعدادات المنظومة من Firestore.';
      }
    } finally {
      isLoading = false;
      if (!disposed) {
        renderTabsOnly();
        renderActivePanelOnly();
      }
    }
  };

  // ===========================================================================
  // 4. بناء التبويبات الستة ومحتوى كل تبويب
  // ===========================================================================

  const renderTabsOnly = () => {
    const host = container.querySelector('[data-dev-tabs]');
    if (!host) return;

    const tabs = [
      { id: 'branding', label: 'الهوية والشعارات', icon: 'palette', count: null },
      {
        id: 'templates',
        label: 'مكتبة القوالب',
        icon: 'layout-template',
        count: cloudTemplates.length,
      },
      { id: 'sections', label: 'الأقسام', icon: 'layers', count: draft.sections.length },
      { id: 'fonts', label: 'الخطوط', icon: 'type', count: draft.fonts.length },
      { id: 'emergency', label: 'الطوارئ والإعلانات', icon: 'alert-octagon', count: null },
      { id: 'system', label: 'المنظومة و VAPID', icon: 'cpu', count: null },
    ];

    host.innerHTML = tabs
      .map(
        (t) => `
          <button
            type="button"
            role="tab"
            class="sys-tab ${activeTab === t.id ? 'is-active' : ''}"
            data-dev-tab="${escapeAttr(t.id)}"
            aria-selected="${activeTab === t.id ? 'true' : 'false'}"
          >
            ${iconHtml(t.icon, 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(t.label)}</span>
            ${
              typeof t.count === 'number'
                ? `<span class="sys-tab-count">${t.count}</span>`
                : ''
            }
          </button>
        `
      )
      .join('');
    renderIcons(host);
  };

  const buildBrandingTabHtml = () => {
    const b = draft.branding;
    const busy = busyKey === 'branding' || busyKey === 'upload-logo';

    return `
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('sparkles', 'hp-icon hp-icon-sm')}
              <span>تسمية الاستوديو وهوية الموقع العام</span>
            </h2>
            <p class="sys-panel-sub">
              يُفصل اسم وشعار الاستوديو الإداري عن اسم وشعار الموقع العام الذي يظهر للقراء وفي قوالب التصميم.
            </p>
          </div>
          <button type="button" class="sys-btn is-primary" data-dev-save="branding" ${
            busy ? 'disabled' : ''
          }>
            ${iconHtml('check', 'hp-icon hp-icon-sm')}
            <span>حفظ الهوية</span>
          </button>
        </div>

        <div class="sys-two-cols">
          <div class="sys-field">
            <label class="sys-label" for="dev-studio-name">اسم الاستوديو الإداري</label>
            <input id="dev-studio-name" type="text" class="sys-input" maxlength="80" value="${escapeAttr(
              b.studioName
            )}" placeholder="استوديو حجرية برس">
          </div>
          <div class="sys-field">
            <label class="sys-label" for="dev-public-name">الاسم العام على القوالب والموقع</label>
            <input id="dev-public-name" type="text" class="sys-input" maxlength="60" value="${escapeAttr(
              b.publicBrandName
            )}" placeholder="حجرية برس">
          </div>
        </div>

        <div class="sys-two-cols">
          <div class="sys-field">
            <label class="sys-label" for="dev-tagline">عبارة اختيارية في شريط القالب السفلي</label>
            <input id="dev-tagline" type="text" class="sys-input" maxlength="80" value="${escapeAttr(
              b.templateBrandTagline
            )}" placeholder="مثال: صوت الحجرية الميداني (اتركه فارغاً للتوسيط النقي)">
          </div>
          <div class="sys-field">
            <label class="sys-label" for="dev-logo-mode">نمط شعار البانر العلوي للاستوديو</label>
            <select id="dev-logo-mode" class="sys-select">
              <option value="square" ${b.logoMode === 'square' ? 'selected' : ''}>شعار مربع + اسم الاستوديو</option>
              <option value="horizontal" ${
                b.logoMode === 'horizontal' ? 'selected' : ''
              }>شعار أفقي عريض</option>
            </select>
          </div>
        </div>
      </section>

      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('image', 'hp-icon hp-icon-sm')}
              <span>الشعارات المفرغة (PNG بشفافية حقيقية على R2)</span>
            </h2>
            <p class="sys-panel-sub">
              ارفع الشعارات بصيغة PNG مفرغة لتظهر بوضوح تام دون مربع أبيض في البانر واستوديو التصميم.
            </p>
          </div>
        </div>

        <div class="sys-logo-grid">
          ${[
            {
              key: 'squareLogoUrl',
              label: 'شعار الاستوديو المربع',
              url: b.squareLogoUrl,
              hint: 'للبانر وأيقونة الاستوديو',
            },
            {
              key: 'horizontalLogoUrl',
              label: 'شعار الاستوديو الأفقي',
              url: b.horizontalLogoUrl,
              hint: 'للوضع الأفقي العريض',
            },
            {
              key: 'publicLogoUrl',
              label: 'شعار الموقع العام والقوالب',
              url: b.publicLogoUrl,
              hint: 'يُدرج تلقائياً في استوديو التصميم',
            },
          ]
            .map(
              (slot) => `
                <div class="sys-logo-card">
                  <div class="sys-logo-preview">
                    ${
                      slot.url
                        ? `<img src="${escapeAttr(slot.url)}" alt="">`
                        : `<span style="color:var(--hp-ink-muted);font-size:0.74rem;">لا يوجد شعار مرفوع</span>`
                    }
                  </div>
                  <div class="sys-logo-name">${escapeHtml(slot.label)}</div>
                  <div class="sys-hint">${escapeHtml(slot.hint)}</div>
                  <div style="display:flex;gap:6px;width:100%;justify-content:center;">
                    <button
                      type="button"
                      class="sys-btn is-sm is-soft"
                      data-dev-upload-logo="${escapeAttr(slot.key)}"
                      ${busy ? 'disabled' : ''}
                    >
                      ${iconHtml('upload', 'hp-icon hp-icon-sm')}
                      <span>رفع PNG</span>
                    </button>
                    ${
                      slot.url
                        ? `<button type="button" class="sys-icon-btn is-danger" data-dev-clear-logo="${escapeAttr(
                            slot.key
                          )}" title="مسح الرابط">${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>`
                        : ''
                    }
                  </div>
                </div>
              `
            )
            .join('')}
        </div>
      </section>
    `;
  };

  const buildTemplatesTabHtml = () => {
    const policy = draft.templatesPolicy;
    const hiddenSet = new Set(policy.hiddenBuiltinIds || []);
    const visibleBuiltinCount = policy.cloudOnly
      ? 0
      : BUILTIN_TEMPLATES.filter((t) => !hiddenSet.has(t.id)).length;
    const busy = busyKey === 'templates-policy';

    return `
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('layout-template', 'hp-icon hp-icon-sm')}
              <span>سياسة مكتبة القوالب (الدفتر الأبيض + المونتاج)</span>
            </h2>
            <p class="sys-panel-sub">
              تحكّم فيما يراه الصحفيون في الخطوة الأخيرة من الدفتر الأبيض واستوديو التصميم: أخفِ أي قالب افتراضي أو اعرض قوالبك السحابية المعتمدة فقط.
            </p>
          </div>
          <div style="display:flex;gap:7px;flex-wrap:wrap;">
            <button type="button" class="sys-btn is-soft is-sm" data-dev-goto="designer">
              ${iconHtml('plus', 'hp-icon hp-icon-sm')}
              <span>تصميم قالب جديد</span>
            </button>
            <button type="button" class="sys-btn is-primary is-sm" data-dev-save="templates-policy" ${
              busy ? 'disabled' : ''
            }>
              ${iconHtml('check', 'hp-icon hp-icon-sm')}
              <span>حفظ السياسة</span>
            </button>
          </div>
        </div>

        <div
          class="sys-switch-row ${policy.cloudOnly ? 'is-on' : ''}"
          data-dev-toggle="tpl-cloud-only"
          role="switch"
          aria-checked="${policy.cloudOnly ? 'true' : 'false'}"
          tabindex="0"
        >
          <div class="sys-switch-info">
            <span class="sys-switch-icon">${iconHtml('cloud', 'hp-icon hp-icon-sm')}</span>
            <div>
              <div class="sys-switch-title">اعتماد القوالب السحابية فقط (إخفاء كل القوالب الافتراضية)</div>
              <div class="sys-switch-desc">
                ${
                  cloudTemplates.length === 0
                    ? 'تنبيه: لا توجد قوالب سحابية محفوظة بعد؛ إذا فعّلت هذا الخيار سيظهر قالب احتياطي واحد حتى تعتمد أول قالب سحابي.'
                    : `عند التفعيل لن يظهر للصحفيين إلا قوالبك السحابية المعتمدة (${cloudTemplates.length} قالب) فقط.`
                }
              </div>
            </div>
          </div>
          <span class="sys-switch ${policy.cloudOnly ? 'is-on' : ''}" aria-hidden="true">
            <span class="sys-switch-knob"></span>
          </span>
        </div>
      </section>

      <section class="sys-panel">
        <div class="sys-panel-head">
          <h3 class="sys-panel-title">
            ${iconHtml('layers', 'hp-icon hp-icon-sm')}
            <span>القوالب الافتراضية المدمجة (${visibleBuiltinCount} ظاهر من ${BUILTIN_TEMPLATES.length})</span>
          </h3>
          ${
            !policy.cloudOnly
              ? `
                <div style="display:flex;gap:6px;">
                  <button type="button" class="sys-btn is-sm is-soft" data-dev-builtin-bulk="show">إظهار الكل</button>
                  <button type="button" class="sys-btn is-sm" data-dev-builtin-bulk="hide">إخفاء الكل</button>
                </div>
              `
              : ''
          }
        </div>

        <div class="sys-list">
          ${BUILTIN_TEMPLATES.map((tpl) => {
            const isHidden = policy.cloudOnly || hiddenSet.has(tpl.id);
            const gA = tpl.thumbGradient?.[0] || '#d91b3e';
            const gB = tpl.thumbGradient?.[1] || '#7a0920';
            return `
              <div class="sys-item-row ${isHidden ? 'is-muted' : ''}">
                <div class="sys-item-main">
                  <span class="sys-tpl-thumb" style="background:linear-gradient(140deg,${escapeAttr(
                    gA
                  )},${escapeAttr(gB)});">
                    ${escapeHtml(tpl.category || 'قالب')}
                  </span>
                  <div style="min-width:0;">
                    <div class="sys-item-title">${escapeHtml(tpl.name)}</div>
                    <div class="sys-item-meta">
                      <span class="sys-badge ${isHidden ? 'is-neutral' : 'is-success'}">
                        ${isHidden ? 'مخفي عن الفريق' : 'ظاهر في الدفتر والمونتاج'}
                      </span>
                    </div>
                  </div>
                </div>

                <div class="sys-item-actions">
                  <button
                    type="button"
                    class="sys-btn is-sm ${isHidden ? 'is-soft' : ''}"
                    data-dev-toggle-builtin="${escapeAttr(tpl.id)}"
                    ${policy.cloudOnly ? 'disabled' : ''}
                  >
                    ${iconHtml(isHidden ? 'eye' : 'eye-off', 'hp-icon hp-icon-sm')}
                    <span>${isHidden ? 'إظهار' : 'إخفاء'}</span>
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <section class="sys-panel">
        <div class="sys-panel-head">
          <h3 class="sys-panel-title">
            ${iconHtml('cloud-upload', 'hp-icon hp-icon-sm')}
            <span>قوالب الفريق السحابية المعتمدة (${cloudTemplates.length})</span>
          </h3>
        </div>

        ${
          cloudTemplates.length === 0
            ? `
              <div class="sys-empty" style="padding:22px 14px;">
                <span class="sys-empty-icon">${iconHtml('layout-template', 'hp-icon')}</span>
                <h3>لا توجد قوالب سحابية معتمدة بعد</h3>
                <p>افتح استوديو مونتاج الصور، صمّم القالب بالصورة والمواضع المناسبة، ثم اضغط «حفظ» ← «اعتماد كقالب للفريق».</p>
                <button type="button" class="sys-btn is-primary is-sm" data-dev-goto="designer">
                  ${iconHtml('layers', 'hp-icon hp-icon-sm')}
                  <span>فتح استوديو التصميم الآن</span>
                </button>
              </div>
            `
            : `
              <div class="sys-list">
                ${cloudTemplates
                  .map((tpl) => {
                    const thumb = tpl.thumbImageUrl || tpl.photo?.defaultImageUrl || '';
                    const gA = tpl.thumbGradient?.[0] || '#d91b3e';
                    const gB = tpl.thumbGradient?.[1] || '#7a0920';
                    return `
                      <div class="sys-item-row">
                        <div class="sys-item-main">
                          <span class="sys-tpl-thumb" style="background:linear-gradient(140deg,${escapeAttr(
                            gA
                          )},${escapeAttr(gB)});">
                            ${
                              thumb
                                ? `<img src="${escapeAttr(thumb)}" alt="" loading="lazy">`
                                : escapeHtml(tpl.category || 'سحابي')
                            }
                          </span>
                          <div style="min-width:0;">
                            <div class="sys-item-title">${escapeHtml(tpl.name)}</div>
                            <div class="sys-item-meta">
                              <span class="sys-badge is-success">قالب سحابي</span>
                              <span>${escapeHtml(tpl.category || 'عام')}</span>
                              <span>${tpl.width}×${tpl.height}</span>
                            </div>
                          </div>
                        </div>

                        <div class="sys-item-actions">
                          <button
                            type="button"
                            class="sys-btn is-sm is-soft"
                            data-dev-open-tpl="${escapeAttr(tpl.id)}"
                          >
                            فتح
                          </button>
                          <button
                            type="button"
                            class="sys-icon-btn is-danger"
                            data-dev-del-tpl="${escapeAttr(tpl.id)}"
                            title="حذف القالب نهائياً"
                          >
                            ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                          </button>
                        </div>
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

  const buildSectionsTabHtml = () => {
    const busy = busyKey === 'sections';
    return `
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('layers', 'hp-icon hp-icon-sm')}
              <span>أقسام الموقع الإخباري وترتيبها (${draft.sections.length})</span>
            </h2>
            <p class="sys-panel-sub">
              تظهر هذه الأقسام في الدفتر الأبيض عند اختيار تصنيف الخبر وفي القائمة الرئيسية للموقع العام.
            </p>
          </div>
          <button type="button" class="sys-btn is-primary" data-dev-save="sections" ${
            busy ? 'disabled' : ''
          }>
            ${iconHtml('check', 'hp-icon hp-icon-sm')}
            <span>حفظ الأقسام</span>
          </button>
        </div>

        <div class="sys-list">
          ${draft.sections
            .map((sec, idx) => {
              const hidden = sec.visible === false;
              return `
                <div class="sys-item-row ${hidden ? 'is-muted' : ''}">
                  <div class="sys-item-main">
                    <span class="sys-switch-icon">${iconHtml(
                      sec.icon || 'folder',
                      'hp-icon hp-icon-sm'
                    )}</span>
                    <div style="min-width:0;">
                      <div class="sys-item-title">${escapeHtml(sec.name)}</div>
                      <div class="sys-item-meta">
                        <span dir="ltr" style="font-family:var(--hp-font-mono);">${escapeHtml(
                          sec.id
                        )}</span>
                        <span>•</span>
                        <span>${hidden ? 'مخفي' : 'ظاهر'}</span>
                      </div>
                    </div>
                  </div>
                  <div class="sys-item-actions">
                    <button type="button" class="sys-icon-btn" data-dev-sec-move="up:${idx}" ${
                      idx === 0 ? 'disabled' : ''
                    } title="تحريك للأعلى">${iconHtml('chevron-up', 'hp-icon hp-icon-sm')}</button>
                    <button type="button" class="sys-icon-btn" data-dev-sec-move="down:${idx}" ${
                      idx === draft.sections.length - 1 ? 'disabled' : ''
                    } title="تحريك للأسفل">${iconHtml('chevron-down', 'hp-icon hp-icon-sm')}</button>
                    <button type="button" class="sys-icon-btn ${
                      !hidden ? 'is-on' : ''
                    }" data-dev-sec-vis="${idx}" title="${hidden ? 'إظهار' : 'إخفاء'}">${iconHtml(
                      hidden ? 'eye-off' : 'eye',
                      'hp-icon hp-icon-sm'
                    )}</button>
                    <button type="button" class="sys-icon-btn is-danger" data-dev-sec-del="${idx}" ${
                      draft.sections.length <= 1 ? 'disabled' : ''
                    } title="حذف القسم">${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>

      <section class="sys-panel">
        <div class="sys-panel-head">
          <h3 class="sys-panel-title">
            ${iconHtml('folder-plus', 'hp-icon hp-icon-sm')}
            <span>إضافة قسم جديد</span>
          </h3>
        </div>

        <div class="sys-two-cols">
          <div class="sys-field">
            <label class="sys-label" for="dev-sec-name">اسم القسم بالعربية *</label>
            <input id="dev-sec-name" type="text" class="sys-input" maxlength="48" value="${escapeAttr(
              newSecDraft.name
            )}" placeholder="مثال: أخبار الحجرية">
          </div>
          <div class="sys-field">
            <label class="sys-label" for="dev-sec-id">المعرّف البرمجي بالإنجليزية (اختياري)</label>
            <input id="dev-sec-id" type="text" class="sys-input is-ltr" maxlength="32" value="${escapeAttr(
              newSecDraft.id
            )}" placeholder="hujariya_local">
          </div>
        </div>

        <div class="sys-two-cols">
          <div class="sys-field">
            <label class="sys-label" for="dev-sec-icon">أيقونة القسم</label>
            <select id="dev-sec-icon" class="sys-select">
              ${SECTION_ICON_OPTIONS.map(
                (o) =>
                  `<option value="${escapeAttr(o.id)}" ${
                    newSecDraft.icon === o.id ? 'selected' : ''
                  }>${escapeHtml(o.label)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="sys-field" style="justify-content:flex-end;">
            <button type="button" class="sys-btn is-soft" style="height:44px;" data-dev-add-sec>
              ${iconHtml('plus', 'hp-icon hp-icon-sm')}
              <span>إضافة إلى القائمة</span>
            </button>
          </div>
        </div>
      </section>
    `;
  };

  const buildFontsTabHtml = () => {
    const busy = busyKey === 'fonts' || busyKey === 'upload-font';
    injectCustomFontsIntoDocument(draft.fonts);

    return `
      <!-- بطاقة الرفع المحلي المباشر للخطوط إلى Cloudflare R2 -->
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('upload-cloud', 'hp-icon hp-icon-sm')}
              <span>رفع ملف خط مباشرة من هاتفك (تخزين سحابي على R2)</span>
            </h2>
            <p class="sys-panel-sub">
              اختر ملف الخط (TTF أو OTF أو WOFF2 أو WOFF) من جهازك؛ سيُرفع إلى مخزنك السحابي ويُحفظ تلقائياً ليظهر فوراً في استوديو المونتاج والموقع العام.
            </p>
          </div>
        </div>

        <div class="sys-field">
          <label class="sys-label" for="dev-fnt-upload-label">اسم الخط الظاهر للمصممين (اختياري)</label>
          <input
            id="dev-fnt-upload-label"
            type="text"
            class="sys-input"
            maxlength="64"
            value="${escapeAttr(fontUploadLabel)}"
            placeholder="مثال: خط الجزيرة العريض (إن تركته فارغاً يُستخدم اسم الملف)"
          >
        </div>

        <button
          type="button"
          class="sys-btn is-primary"
          style="width:100%;height:46px;"
          data-dev-upload-font
          ${busy ? 'disabled' : ''}
        >
          ${iconHtml('upload', 'hp-icon hp-icon-sm')}
          <span>${
            busyKey === 'upload-font'
              ? 'جارٍ رفع وتثبيت الخط على R2...'
              : 'اختيار ورفع ملف خط من جهازك (TTF / OTF / WOFF2)'
          }</span>
        </button>
      </section>

      <!-- قائمة الخطوط المثبّتة مع معاينة حية + إضافات Google Fonts السريعة -->
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('type', 'hp-icon hp-icon-sm')}
              <span>الخطوط العربية المخصّصة المثبّتة (${draft.fonts.length})</span>
            </h2>
            <p class="sys-panel-sub">
              خطوط «الإسكندرية» و«المراعي» مدمجة افتراضياً، وكل خط ترفعه أو تضيفه هنا يتوفّر لكامل الفريق.
            </p>
          </div>
          <button type="button" class="sys-btn is-soft" data-dev-save="fonts" ${
            busy ? 'disabled' : ''
          }>
            ${iconHtml('check', 'hp-icon hp-icon-sm')}
            <span>حفظ التعديلات</span>
          </button>
        </div>

        <div class="sys-field">
          <span class="sys-label">إضافة سريعة من مكتبة Google Fonts</span>
          <div class="sys-tabs">
            ${QUICK_ARABIC_FONT_PRESETS.map((p, idx) => {
              const exists = draft.fonts.some(
                (f) => String(f.name || '').toLowerCase() === p.name.toLowerCase()
              );
              return `
                <button
                  type="button"
                  class="sys-tab ${exists ? 'is-active' : ''}"
                  data-dev-quick-font="${idx}"
                >
                  ${iconHtml(exists ? 'check' : 'plus', 'hp-icon hp-icon-sm')}
                  <span>${escapeHtml(p.label)}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>

        ${
          draft.fonts.length === 0
            ? '<p class="sys-panel-sub">لم تُرفع خطوط مخصّصة بعد — ارفع ملف خط من جهازك بالأعلى أو اختر خطاً سريعاً.</p>'
            : `
              <div class="sys-list">
                ${draft.fonts
                  .map((f, idx) => {
                    const isR2 = f.source === 'r2' || Boolean(f.key);
                    const family = String(f.family || f.name || '').replace(/["'`;\\{}]/g, '');
                    const extTag = f.ext ? String(f.ext).toUpperCase() : '';
                    const sizeTag = formatFontSizeLabel(f.size);
                    return `
                      <div class="sys-item-row" style="align-items:flex-start;">
                        <div class="sys-item-main" style="align-items:flex-start;">
                          <span class="sys-switch-icon">${iconHtml('type', 'hp-icon hp-icon-sm')}</span>
                          <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:4px;">
                            <div class="sys-item-title">${escapeHtml(f.label || f.name)}</div>
                            <div
                              style="font-family:'${escapeAttr(
                                family
                              )}',var(--hp-font-heading,sans-serif);font-size:0.95rem;font-weight:700;color:var(--hp-ink);line-height:1.5;padding:4px 8px;border-radius:10px;background:rgba(255,241,242,0.55);"
                            >
                              حجرية برس — معاينة حية للخط العربي في العناوين
                            </div>
                            <div class="sys-item-meta">
                              <span class="sys-badge ${isR2 ? 'is-success' : 'is-info'}">
                                ${isR2 ? 'مخزّن على R2' : 'رابط خارجي'}
                              </span>
                              ${extTag ? `<span class="sys-badge is-neutral">${escapeHtml(extTag)}</span>` : ''}
                              ${sizeTag ? `<span>${escapeHtml(sizeTag)}</span>` : ''}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          class="sys-icon-btn is-danger"
                          data-dev-del-font="${idx}"
                          title="حذف الخط"
                          ${busy ? 'disabled' : ''}
                        >
                          ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                        </button>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </section>

      <!-- خيار متقدم مطوي لإضافة خط عبر رابط خارجي عند الحاجة -->
      <section class="sys-panel">
        <details>
          <summary style="cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;font-family:var(--hp-font-heading);font-size:0.86rem;font-weight:800;color:var(--hp-ink-secondary);">
            <span style="display:inline-flex;align-items:center;gap:7px;">
              ${iconHtml('link', 'hp-icon hp-icon-sm')}
              <span>خيار متقدم: إضافة خط عبر رابط خارجي (CSS أو WOFF2)</span>
            </span>
            ${iconHtml('chevron-down', 'hp-icon hp-icon-sm')}
          </summary>

          <div style="display:flex;flex-direction:column;gap:11px;margin-top:14px;">
            <div class="sys-two-cols">
              <div class="sys-field">
                <label class="sys-label" for="dev-fnt-name">الاسم البرمجي (بالإنجليزي)</label>
                <input id="dev-fnt-name" type="text" class="sys-input is-ltr" value="${escapeAttr(
                  newFontDraft.name
                )}" placeholder="AlJazeera">
              </div>
              <div class="sys-field">
                <label class="sys-label" for="dev-fnt-label">الاسم الظاهر للمصممين</label>
                <input id="dev-fnt-label" type="text" class="sys-input" value="${escapeAttr(
                  newFontDraft.label
                )}" placeholder="خط الجزيرة">
              </div>
            </div>

            <div class="sys-field">
              <label class="sys-label" for="dev-fnt-url">رابط الخط (Google Fonts CSS أو ملف خط مباشر) *</label>
              <input id="dev-fnt-url" type="url" class="sys-input is-ltr" value="${escapeAttr(
                newFontDraft.url
              )}" placeholder="https://fonts.googleapis.com/css2?family=...">
            </div>

            <div style="display:flex;justify-content:flex-end;">
              <button type="button" class="sys-btn is-soft" data-dev-add-font ${
                busy ? 'disabled' : ''
              }>
                ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                <span>إضافة وحفظ الخط</span>
              </button>
            </div>
          </div>
        </details>
      </section>
    `;
  };

  const buildEmergencyTabHtml = () => {
    const em = draft.emergency;
    const ads = draft.ads;
    const emColor = getEmergencyColor(em.themeId);

    return `
      <section class="sys-panel ${em.active ? 'is-danger-zone' : ''}">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('alert-octagon', 'hp-icon hp-icon-sm')}
              <span>وضع الطوارئ التحريرية العاجلة</span>
            </h2>
            <p class="sys-panel-sub">
              يُظهر شريط استنفار بارز أعلى الاستوديو والموقع العام طوال فترة التغطية الطارئة.
            </p>
          </div>
          <button type="button" class="sys-btn is-primary" data-dev-save="emergency" ${
            busyKey === 'emergency' ? 'disabled' : ''
          }>
            ${iconHtml('check', 'hp-icon hp-icon-sm')}
            <span>حفظ الطوارئ</span>
          </button>
        </div>

        <div
          class="sys-switch-row ${em.active ? 'is-on' : ''}"
          data-dev-toggle="em-active"
          role="switch"
          aria-checked="${em.active ? 'true' : 'false'}"
          tabindex="0"
        >
          <div class="sys-switch-info">
            <span class="sys-switch-icon">${iconHtml('siren', 'hp-icon hp-icon-sm')}</span>
            <div>
              <div class="sys-switch-title">تفعيل شريط الطوارئ الآن</div>
              <div class="sys-switch-desc">يظهر فوراً لكل أعضاء الكادر المتصلين والموقع العام.</div>
            </div>
          </div>
          <span class="sys-switch ${em.active ? 'is-on' : ''}" aria-hidden="true">
            <span class="sys-switch-knob"></span>
          </span>
        </div>

        <div class="sys-theme-grid">
          ${EMERGENCY_THEMES.map(
            (th) => `
              <button
                type="button"
                class="sys-theme-card ${em.themeId === th.id ? 'is-selected' : ''}"
                data-dev-em-theme="${escapeAttr(th.id)}"
              >
                <span class="sys-theme-dot" style="background:${escapeAttr(th.color)};"></span>
                <span>${escapeHtml(th.label)}</span>
              </button>
            `
          ).join('')}
        </div>

        <div class="sys-two-cols">
          <div class="sys-field">
            <label class="sys-label" for="dev-em-title">عنوان شريط الطوارئ</label>
            <input id="dev-em-title" type="text" class="sys-input" maxlength="100" value="${escapeAttr(
              em.title
            )}" placeholder="حالة طوارئ تحريرية">
          </div>
          <div class="sys-field">
            <label class="sys-label" for="dev-em-msg">رسالة التوجيه المختصرة</label>
            <input id="dev-em-msg" type="text" class="sys-input" maxlength="260" value="${escapeAttr(
              em.message
            )}" placeholder="مثال: تغطية مستمرة للأحداث الميدانية — يرجى التزام التحديث الفوري">
          </div>
        </div>

        <div class="sys-emergency-preview" data-dev-em-preview style="background:${escapeAttr(
          emColor
        )};">
          ${iconHtml('alert-octagon', 'hp-icon hp-icon-sm')}
          <span data-dev-em-preview-title>${escapeHtml(em.title || 'حالة طوارئ تحريرية')}</span>
          <span data-dev-em-preview-msg style="opacity:0.9;font-weight:500;">${
            em.message ? `— ${escapeHtml(em.message)}` : ''
          }</span>
        </div>
      </section>

      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('megaphone', 'hp-icon hp-icon-sm')}
              <span>الإعلانات ومساحات الرعاية</span>
            </h2>
            <p class="sys-panel-sub">إدارة شارة المحتوى الإعلاني وأماكن ظهور الرعايات في الموقع العام.</p>
          </div>
          <button type="button" class="sys-btn is-soft" data-dev-save="ads" ${
            busyKey === 'ads' ? 'disabled' : ''
          }>
            ${iconHtml('check', 'hp-icon hp-icon-sm')}
            <span>حفظ الإعلانات</span>
          </button>
        </div>

        <div
          class="sys-switch-row ${ads.enabled ? 'is-on' : ''}"
          data-dev-toggle="ads-enabled"
          role="switch"
          aria-checked="${ads.enabled ? 'true' : 'false'}"
          tabindex="0"
        >
          <div class="sys-switch-info">
            <span class="sys-switch-icon">${iconHtml('megaphone', 'hp-icon hp-icon-sm')}</span>
            <div>
              <div class="sys-switch-title">تفعيل نظام الإعلانات والرعاية</div>
              <div class="sys-switch-desc">يسمح بظهور المساحات الإعلانية المفعّلة أدناه في الموقع العام.</div>
            </div>
          </div>
          <span class="sys-switch ${ads.enabled ? 'is-on' : ''}" aria-hidden="true">
            <span class="sys-switch-knob"></span>
          </span>
        </div>

        <div class="sys-two-cols">
          <div
            class="sys-switch-row ${ads.headerSlotEnabled ? 'is-on' : ''}"
            data-dev-toggle="ads-header"
            role="switch"
            aria-checked="${ads.headerSlotEnabled ? 'true' : 'false'}"
            tabindex="0"
          >
            <div class="sys-switch-info">
              <div class="sys-switch-title">مساحة أعلى الصفحة</div>
            </div>
            <span class="sys-switch ${ads.headerSlotEnabled ? 'is-on' : ''}" aria-hidden="true">
              <span class="sys-switch-knob"></span>
            </span>
          </div>

          <div
            class="sys-switch-row ${ads.articleSlotEnabled ? 'is-on' : ''}"
            data-dev-toggle="ads-article"
            role="switch"
            aria-checked="${ads.articleSlotEnabled ? 'true' : 'false'}"
            tabindex="0"
          >
            <div class="sys-switch-info">
              <div class="sys-switch-title">مساحة داخل المقالات</div>
            </div>
            <span class="sys-switch ${ads.articleSlotEnabled ? 'is-on' : ''}" aria-hidden="true">
              <span class="sys-switch-knob"></span>
            </span>
          </div>
        </div>

        <div class="sys-two-cols">
          <div class="sys-field">
            <label class="sys-label" for="dev-ads-badge">نص شارة المادة الإعلانية</label>
            <input id="dev-ads-badge" type="text" class="sys-input" maxlength="48" value="${escapeAttr(
              ads.sponsorBadgeText
            )}">
          </div>
          <div class="sys-field">
            <label class="sys-label" for="dev-ads-wa">واتساب الإعلانات (اختياري)</label>
            <input id="dev-ads-wa" type="tel" class="sys-input is-ltr" maxlength="32" value="${escapeAttr(
              ads.contactWhatsApp
            )}" placeholder="+9677...">
          </div>
        </div>
      </section>
    `;
  };

  const buildSystemTabHtml = () => {
    const sys = draft.system;
    const busy = busyKey === 'system';

    return `
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('cpu', 'hp-icon hp-icon-sm')}
              <span>النطاقات، مفتاح VAPID، ومفاتيح تشغيل المنظومة</span>
            </h2>
            <p class="sys-panel-sub">
              المفتاح العام (VAPID Public Key) يُحفظ هنا لربط إشعارات الهواتف، بينما يبقى المفتاح الخاص (VAPID_PRIVATE_KEY) محفوظاً بأمان داخل أسرار Cloudflare Worker فقط.
            </p>
          </div>
          <button type="button" class="sys-btn is-primary" data-dev-save="system" ${
            busy ? 'disabled' : ''
          }>
            ${iconHtml('check', 'hp-icon hp-icon-sm')}
            <span>حفظ إعدادات المنظومة</span>
          </button>
        </div>

        <div class="sys-two-cols">
          <div class="sys-field">
            <label class="sys-label" for="dev-public-origin">رابط الموقع العام (Public Origin)</label>
            <input id="dev-public-origin" type="url" class="sys-input is-ltr" value="${escapeAttr(
              sys.publicOrigin
            )}" placeholder="https://hujariyapress.rawi-ye.com">
          </div>
          <div class="sys-field">
            <label class="sys-label" for="dev-studio-origin">رابط الاستوديو (Studio Origin)</label>
            <input id="dev-studio-origin" type="url" class="sys-input is-ltr" value="${escapeAttr(
              sys.studioOrigin
            )}">
          </div>
        </div>

        <div class="sys-field">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <label class="sys-label" for="dev-vapid-key">مفتاح إشعارات الهاتف العام (VAPID Public Key)</label>
            ${
              sys.vapidPublicKey
                ? `<button type="button" class="sys-btn is-sm is-soft" data-dev-copy-vapid>${iconHtml(
                    'copy',
                    'hp-icon hp-icon-sm'
                  )}<span>نسخ</span></button>`
                : ''
            }
          </div>
          <input id="dev-vapid-key" type="text" class="sys-input is-ltr" value="${escapeAttr(
            sys.vapidPublicKey
          )}" placeholder="BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg...">
        </div>

        <div
          class="sys-switch-row ${sys.secretChatEnabled ? 'is-on' : ''}"
          data-dev-toggle="sys-chat"
          role="switch"
          aria-checked="${sys.secretChatEnabled ? 'true' : 'false'}"
          tabindex="0"
        >
          <div class="sys-switch-info">
            <span class="sys-switch-icon">${iconHtml('message-circle', 'hp-icon hp-icon-sm')}</span>
            <div>
              <div class="sys-switch-title">تشغيل قناة المراسلات السرية للمخوّلين</div>
              <div class="sys-switch-desc">عند الإيقاف تختفي المراسلات السرية عن جميع الكادر ما عدا مطور المنصة.</div>
            </div>
          </div>
          <span class="sys-switch ${sys.secretChatEnabled ? 'is-on' : ''}" aria-hidden="true">
            <span class="sys-switch-knob"></span>
          </span>
        </div>

        <div
          class="sys-switch-row ${sys.maintenanceMode ? 'is-on' : ''}"
          data-dev-toggle="sys-maint"
          role="switch"
          aria-checked="${sys.maintenanceMode ? 'true' : 'false'}"
          tabindex="0"
        >
          <div class="sys-switch-info">
            <span class="sys-switch-icon">${iconHtml('wrench', 'hp-icon hp-icon-sm')}</span>
            <div>
              <div class="sys-switch-title">وضع الصيانة المؤقتة للموقع العام</div>
              <div class="sys-switch-desc">إشارة سحابية للموقع العام بعرض صفحة التحديث المؤقت مع بقاء الاستوديو عاملاً.</div>
            </div>
          </div>
          <span class="sys-switch ${sys.maintenanceMode ? 'is-on' : ''}" aria-hidden="true">
            <span class="sys-switch-knob"></span>
          </span>
        </div>
      </section>

      <section class="sys-panel">
        <div class="sys-panel-head">
          <h3 class="sys-panel-title">
            ${iconHtml('stethoscope', 'hp-icon hp-icon-sm')}
            <span>أدوات التشخيص والوصول السريع</span>
          </h3>
        </div>

        <div class="sys-quick-grid">
          <button type="button" class="sys-quick-tile" data-dev-op="diagnostics">
            <span class="sys-quick-tile-icon">${iconHtml('stethoscope', 'hp-icon')}</span>
            <span>الفاحص الجراحي</span>
          </button>
          <button type="button" class="sys-quick-tile" data-dev-goto="staff">
            <span class="sys-quick-tile-icon">${iconHtml('users', 'hp-icon')}</span>
            <span>الكادر والصلاحيات</span>
          </button>
          <button type="button" class="sys-quick-tile" data-dev-goto="support">
            <span class="sys-quick-tile-icon">${iconHtml('life-buoy', 'hp-icon')}</span>
            <span>تذاكر الدعم الفني</span>
          </button>
        </div>
      </section>
    `;
  };

  const renderActivePanelOnly = () => {
    const host = container.querySelector('[data-dev-panel-host]');
    if (!host) return;

    if (isLoading) {
      host.innerHTML = `
        <div class="sys-skeleton"></div>
        <div class="sys-skeleton" style="height:150px;"></div>
      `;
      return;
    }

    if (loadError) {
      host.innerHTML = `
        <div class="sys-empty">
          <span class="sys-empty-icon">${iconHtml('wifi-off', 'hp-icon hp-icon-lg')}</span>
          <h3>تعذّر تحميل إعدادات المنظومة</h3>
          <p>${escapeHtml(loadError)}</p>
          <button type="button" class="sys-btn is-primary" data-dev-op="reload">
            ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
            <span>إعادة المحاولة</span>
          </button>
        </div>
      `;
      renderIcons(host);
      return;
    }

    let html = '';
    if (activeTab === 'branding') html = buildBrandingTabHtml();
    else if (activeTab === 'templates') html = buildTemplatesTabHtml();
    else if (activeTab === 'sections') html = buildSectionsTabHtml();
    else if (activeTab === 'fonts') html = buildFontsTabHtml();
    else if (activeTab === 'emergency') html = buildEmergencyTabHtml();
    else html = buildSystemTabHtml();

    host.innerHTML = html;
    renderIcons(host);
  };

  // ===========================================================================
  // 5. بناء الهيكل العام
  // ===========================================================================

  container.innerHTML = `
    <div class="sys-page">
      <section class="sys-hero">
        <div class="sys-hero-top">
          <div class="sys-hero-title-wrap">
            <h1 class="sys-hero-title">
              <span class="sys-hero-icon">${iconHtml('terminal', 'hp-icon')}</span>
              <span>مركز المطور وإعدادات المنظومة</span>
            </h1>
            <p class="sys-hero-sub">
              تحكم مركزي في هوية المنصة، مكتبة القوالب، الأقسام، الخطوط العربية، الطوارئ، ومفاتيح التشغيل.
            </p>
          </div>
          <div class="sys-hero-actions">
            <button type="button" class="sys-btn is-sm is-soft" data-dev-op="preview-journalist">
              ${iconHtml('eye', 'hp-icon hp-icon-sm')}
              <span>معاينة الصحفي</span>
            </button>
            <button type="button" class="sys-btn is-sm" data-dev-op="diagnostics">
              ${iconHtml('stethoscope', 'hp-icon hp-icon-sm')}
              <span>الفاحص</span>
            </button>
          </div>
        </div>

        <div class="sys-tabs" role="tablist" data-dev-tabs></div>
      </section>

      <div style="display:flex;flex-direction:column;gap:14px;" data-dev-panel-host></div>
      <input type="file" id="dev-logo-file" accept="image/*" hidden>
      <input type="file" id="dev-font-file" hidden>
    </div>
  `;

  renderIcons(container);
  renderTabsOnly();
  hydrateData();

  // ===========================================================================
  // 6. معالجة الإدخال، رفع الشعارات والخطوط، وحفظ كل قسم سحابياً
  // ===========================================================================

  const runSave = async (key, btn, fn, successMsg) => {
    if (busyKey) return;
    busyKey = key;
    if (btn instanceof HTMLButtonElement) setButtonBusy(btn, true, 'جارٍ الحفظ...');
    try {
      await fn();
      if (!disposed) {
        showToast(successMsg, { type: 'success' });
        renderTabsOnly();
      }
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر حفظ الإعدادات.', { type: 'error', duration: 5200 });
      }
    } finally {
      busyKey = '';
      if (!disposed && btn instanceof HTMLButtonElement) setButtonBusy(btn, false);
    }
  };

  const onInput = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.id === 'dev-studio-name' && t instanceof HTMLInputElement) {
      draft.branding.studioName = t.value;
    } else if (t.id === 'dev-public-name' && t instanceof HTMLInputElement) {
      draft.branding.publicBrandName = t.value;
    } else if (t.id === 'dev-tagline' && t instanceof HTMLInputElement) {
      draft.branding.templateBrandTagline = t.value;
    } else if (t.id === 'dev-sec-name' && t instanceof HTMLInputElement) {
      newSecDraft.name = t.value;
    } else if (t.id === 'dev-sec-id' && t instanceof HTMLInputElement) {
      newSecDraft.id = t.value;
    } else if (t.id === 'dev-fnt-upload-label' && t instanceof HTMLInputElement) {
      fontUploadLabel = t.value;
    } else if (t.id === 'dev-fnt-name' && t instanceof HTMLInputElement) {
      newFontDraft.name = t.value;
    } else if (t.id === 'dev-fnt-label' && t instanceof HTMLInputElement) {
      newFontDraft.label = t.value;
    } else if (t.id === 'dev-fnt-url' && t instanceof HTMLInputElement) {
      newFontDraft.url = t.value;
    } else if (t.id === 'dev-em-title' && t instanceof HTMLInputElement) {
      draft.emergency.title = t.value;
      const pv = container.querySelector('[data-dev-em-preview-title]');
      if (pv) pv.textContent = t.value || 'حالة طوارئ تحريرية';
    } else if (t.id === 'dev-em-msg' && t instanceof HTMLInputElement) {
      draft.emergency.message = t.value;
      const pv = container.querySelector('[data-dev-em-preview-msg]');
      if (pv) pv.textContent = t.value ? `— ${t.value}` : '';
    } else if (t.id === 'dev-ads-badge' && t instanceof HTMLInputElement) {
      draft.ads.sponsorBadgeText = t.value;
    } else if (t.id === 'dev-ads-wa' && t instanceof HTMLInputElement) {
      draft.ads.contactWhatsApp = t.value;
    } else if (t.id === 'dev-public-origin' && t instanceof HTMLInputElement) {
      draft.system.publicOrigin = t.value;
    } else if (t.id === 'dev-studio-origin' && t instanceof HTMLInputElement) {
      draft.system.studioOrigin = t.value;
    } else if (t.id === 'dev-vapid-key' && t instanceof HTMLInputElement) {
      draft.system.vapidPublicKey = t.value;
    }
  };

  const onChange = async (event) => {
    const t = event.target;

    if (t instanceof HTMLSelectElement) {
      if (t.id === 'dev-logo-mode') draft.branding.logoMode = t.value;
      else if (t.id === 'dev-sec-icon') newSecDraft.icon = t.value;
      return;
    }

    if (t instanceof HTMLInputElement && t.id === 'dev-logo-file') {
      const file = t.files?.[0];
      t.value = '';
      if (!file || !activeUploadTarget) return;

      const targetField = activeUploadTarget;
      activeUploadTarget = '';
      busyKey = 'upload-logo';
      renderActivePanelOnly();

      try {
        const up = await uploadSystemImageFile(file, {
          folder: 'branding/logos',
          preserveAlpha: true,
          maxSide: 1024,
        });
        if (!disposed && up?.url) {
          draft.branding[targetField] = up.url;
          showToast('تم رفع الشعار المفرغ إلى R2 — اضغط «حفظ الهوية» للاعتماد.', {
            type: 'success',
          });
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر رفع الشعار.', { type: 'error' });
        }
      } finally {
        busyKey = '';
        if (!disposed) renderActivePanelOnly();
      }
      return;
    }

    if (t instanceof HTMLInputElement && t.id === 'dev-font-file') {
      const file = t.files?.[0];
      t.value = '';
      if (!file || busyKey) return;

      busyKey = 'upload-font';
      renderActivePanelOnly();

      try {
        const newFont = await uploadSystemFontFile(file, { label: fontUploadLabel });
        if (disposed) return;

        const nextFonts = [...draft.fonts, newFont];
        const saved = await saveFontsSettings(nextFonts);
        if (disposed) return;

        draft.fonts = Array.isArray(saved.fonts) ? saved.fonts : nextFonts;
        fontUploadLabel = '';
        showToast(`تم رفع وتثبيت «${newFont.label}» سحابياً على R2 بنجاح.`, {
          type: 'success',
          duration: 4200,
        });
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر رفع ملف الخط إلى R2.', {
            type: 'error',
            duration: 5500,
          });
        }
      } finally {
        busyKey = '';
        if (!disposed) {
          renderTabsOnly();
          renderActivePanelOnly();
        }
      }
    }
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    // 1) التبويبات
    const tabBtn = el.closest('[data-dev-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const next = tabBtn.getAttribute('data-dev-tab') || 'branding';
      if (next !== activeTab) {
        activeTab = next;
        renderTabsOnly();
        renderActivePanelOnly();
      }
      return;
    }

    // 2) انتقالات سريعة وإجراءات الترويسة
    const gotoEl = el.closest('[data-dev-goto]');
    if (gotoEl instanceof HTMLElement) {
      const route = gotoEl.getAttribute('data-dev-goto');
      if (route) await navigateTo(route);
      return;
    }

    const opEl = el.closest('[data-dev-op]');
    if (opEl instanceof HTMLElement) {
      const op = opEl.getAttribute('data-dev-op');
      if (op === 'diagnostics') openDiagnostics();
      else if (op === 'reload') await hydrateData();
      else if (op === 'preview-journalist') {
        setPreviewAsJournalist(true);
        showToast('تم تفعيل وضع معاينة الصحفي — يمكنك إنهاؤه من البانر العلوي.', { type: 'info' });
      }
      return;
    }

    // 3) رفع أو مسح الشعارات
    const upLogoBtn = el.closest('[data-dev-upload-logo]');
    if (upLogoBtn instanceof HTMLButtonElement) {
      activeUploadTarget = upLogoBtn.getAttribute('data-dev-upload-logo') || '';
      container.querySelector('#dev-logo-file')?.click();
      return;
    }

    const clearLogoBtn = el.closest('[data-dev-clear-logo]');
    if (clearLogoBtn instanceof HTMLButtonElement) {
      const key = clearLogoBtn.getAttribute('data-dev-clear-logo') || '';
      if (key in draft.branding) {
        draft.branding[key] = '';
        renderActivePanelOnly();
      }
      return;
    }

    // 4) مفاتيح التبديل (Switches)
    const toggleRow = el.closest('[data-dev-toggle]');
    if (toggleRow instanceof HTMLElement) {
      const key = toggleRow.getAttribute('data-dev-toggle');
      if (key === 'tpl-cloud-only') {
        draft.templatesPolicy.cloudOnly = !draft.templatesPolicy.cloudOnly;
      } else if (key === 'em-active') {
        draft.emergency.active = !draft.emergency.active;
      } else if (key === 'ads-enabled') {
        draft.ads.enabled = !draft.ads.enabled;
      } else if (key === 'ads-header') {
        draft.ads.headerSlotEnabled = !draft.ads.headerSlotEnabled;
      } else if (key === 'ads-article') {
        draft.ads.articleSlotEnabled = !draft.ads.articleSlotEnabled;
      } else if (key === 'sys-chat') {
        draft.system.secretChatEnabled = !draft.system.secretChatEnabled;
      } else if (key === 'sys-maint') {
        draft.system.maintenanceMode = !draft.system.maintenanceMode;
      }
      renderActivePanelOnly();
      return;
    }

    // 5) إدارة القوالب الافتراضية والسحابية
    const toggleBuiltinBtn = el.closest('[data-dev-toggle-builtin]');
    if (toggleBuiltinBtn instanceof HTMLButtonElement) {
      const tid = toggleBuiltinBtn.getAttribute('data-dev-toggle-builtin') || '';
      const set = new Set(draft.templatesPolicy.hiddenBuiltinIds || []);
      if (set.has(tid)) set.delete(tid);
      else set.add(tid);
      draft.templatesPolicy.hiddenBuiltinIds = Array.from(set);
      renderActivePanelOnly();
      return;
    }

    const bulkBuiltinBtn = el.closest('[data-dev-builtin-bulk]');
    if (bulkBuiltinBtn instanceof HTMLButtonElement) {
      const mode = bulkBuiltinBtn.getAttribute('data-dev-builtin-bulk');
      draft.templatesPolicy.hiddenBuiltinIds =
        mode === 'hide' ? BUILTIN_TEMPLATES.map((t) => t.id) : [];
      renderActivePanelOnly();
      return;
    }

    const openTplBtn = el.closest('[data-dev-open-tpl]');
    if (openTplBtn instanceof HTMLButtonElement) {
      const tid = openTplBtn.getAttribute('data-dev-open-tpl') || '';
      if (tid) await navigateTo('designer', { templateId: tid });
      return;
    }

    const delTplBtn = el.closest('[data-dev-del-tpl]');
    if (delTplBtn instanceof HTMLButtonElement) {
      const tid = delTplBtn.getAttribute('data-dev-del-tpl') || '';
      const found = cloudTemplates.find((t) => t.id === tid);
      if (!found) return;
      const ok = await confirmModal({
        title: 'حذف القالب السحابي نهائياً',
        icon: 'trash-2',
        tone: 'danger',
        message: `سيُحذف قالب «${found.name}» نهائياً من الدفتر الأبيض واستوديو التصميم لجميع الكادر. هل أنت متأكد؟`,
        confirmText: 'حذف نهائي',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;
      try {
        await deleteCustomTemplate(tid);
        cloudTemplates = cloudTemplates.filter((t) => t.id !== tid);
        renderTabsOnly();
        renderActivePanelOnly();
        showToast('تم حذف القالب السحابي بنجاح.', { type: 'info' });
      } catch (err) {
        showToast(err?.message || 'تعذّر حذف القالب.', { type: 'error' });
      }
      return;
    }

    // 6) إدارة الأقسام
    const secMoveBtn = el.closest('[data-dev-sec-move]');
    if (secMoveBtn instanceof HTMLButtonElement) {
      const [dir, idxStr] = (secMoveBtn.getAttribute('data-dev-sec-move') || '').split(':');
      const idx = Number(idxStr);
      const target = dir === 'up' ? idx - 1 : idx + 1;
      if (target >= 0 && target < draft.sections.length) {
        const [moved] = draft.sections.splice(idx, 1);
        draft.sections.splice(target, 0, moved);
        renderActivePanelOnly();
      }
      return;
    }

    const secVisBtn = el.closest('[data-dev-sec-vis]');
    if (secVisBtn instanceof HTMLButtonElement) {
      const idx = Number(secVisBtn.getAttribute('data-dev-sec-vis'));
      if (draft.sections[idx]) {
        draft.sections[idx].visible = draft.sections[idx].visible === false;
        renderActivePanelOnly();
      }
      return;
    }

    const secDelBtn = el.closest('[data-dev-sec-del]');
    if (secDelBtn instanceof HTMLButtonElement) {
      const idx = Number(secDelBtn.getAttribute('data-dev-sec-del'));
      if (draft.sections.length > 1 && draft.sections[idx]) {
        draft.sections.splice(idx, 1);
        renderTabsOnly();
        renderActivePanelOnly();
      }
      return;
    }

    if (el.closest('[data-dev-add-sec]')) {
      const name = newSecDraft.name.trim();
      if (name.length < 2) {
        showToast('اكتب اسم القسم بالعربية أولاً.', { type: 'warning' });
        return;
      }
      const cleanId =
        newSecDraft.id
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '') || `sec_${Date.now().toString(36)}`;
      draft.sections.push({
        id: cleanId,
        name,
        icon: newSecDraft.icon || 'newspaper',
        visible: true,
      });
      newSecDraft = { name: '', id: '', icon: 'newspaper' };
      renderTabsOnly();
      renderActivePanelOnly();
      showToast('تمت إضافة القسم للقائمة — اضغط «حفظ الأقسام» للاعتماد.', { type: 'info' });
      return;
    }

    // 7) إدارة الخطوط العربية (رفع محلي إلى R2 + Google Fonts + حذف نظيف)
    if (el.closest('[data-dev-upload-font]')) {
      if (busyKey) return;
      container.querySelector('#dev-font-file')?.click();
      return;
    }

    const quickFontBtn = el.closest('[data-dev-quick-font]');
    if (quickFontBtn instanceof HTMLButtonElement) {
      const idx = Number(quickFontBtn.getAttribute('data-dev-quick-font'));
      const preset = QUICK_ARABIC_FONT_PRESETS[idx];
      if (!preset) return;
      const existingIdx = draft.fonts.findIndex(
        (f) => String(f.name || '').toLowerCase() === preset.name.toLowerCase()
      );
      if (existingIdx >= 0) {
        draft.fonts.splice(existingIdx, 1);
      } else {
        draft.fonts.push({
          id: `fnt_${preset.name.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
          name: preset.name,
          family: preset.name,
          label: preset.label,
          url: preset.url,
          source: 'link',
        });
      }
      renderTabsOnly();
      renderActivePanelOnly();
      return;
    }

    const delFontBtn = el.closest('[data-dev-del-font]');
    if (delFontBtn instanceof HTMLButtonElement) {
      const idx = Number(delFontBtn.getAttribute('data-dev-del-font'));
      const targetFont = draft.fonts[idx];
      if (!targetFont || busyKey) return;

      const isR2 = targetFont.source === 'r2' || Boolean(targetFont.key);
      if (isR2) {
        const ok = await confirmModal({
          title: 'حذف الخط المرفوع من R2',
          icon: 'trash-2',
          tone: 'danger',
          message: `سيُزال خط «${targetFont.label || targetFont.name}» من الاستوديو والموقع العام ومخزن R2. هل تؤكد الحذف؟`,
          confirmText: 'حذف الخط',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
      }

      busyKey = 'fonts';
      renderActivePanelOnly();
      try {
        const nextFonts = draft.fonts.filter((_, i) => i !== idx);
        const saved = await saveFontsSettings(nextFonts);
        if (targetFont.key) {
          await deleteUploadedFontAsset(targetFont.key);
        }
        if (!disposed) {
          draft.fonts = Array.isArray(saved.fonts) ? saved.fonts : nextFonts;
          showToast('تم حذف الخط وتحديث القائمة سحابياً.', { type: 'info' });
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر حذف الخط.', { type: 'error' });
        }
      } finally {
        busyKey = '';
        if (!disposed) {
          renderTabsOnly();
          renderActivePanelOnly();
        }
      }
      return;
    }

    if (el.closest('[data-dev-add-font]')) {
      const url = newFontDraft.url.trim();
      const label = newFontDraft.label.trim();
      const name = newFontDraft.name.trim() || label;
      if (!url || !name) {
        showToast('أدخل اسم الخط ورابطه أولاً.', { type: 'warning' });
        return;
      }

      const nextFonts = [
        ...draft.fonts,
        {
          id: `fnt_${Date.now().toString(36)}`,
          name,
          family: name,
          label: label || name,
          url,
          source: 'link',
        },
      ];

      await runSave(
        'fonts',
        el.closest('[data-dev-add-font]'),
        async () => {
          const saved = await saveFontsSettings(nextFonts);
          draft.fonts = Array.isArray(saved.fonts) ? saved.fonts : nextFonts;
          newFontDraft = { name: '', label: '', url: '' };
          renderActivePanelOnly();
        },
        'تمت إضافة وحفظ الخط بنجاح.'
      );
      return;
    }

    // 8) طراز الطوارئ ونسخ VAPID
    const emThemeBtn = el.closest('[data-dev-em-theme]');
    if (emThemeBtn instanceof HTMLButtonElement) {
      draft.emergency.themeId = emThemeBtn.getAttribute('data-dev-em-theme') || 'crimson-alert';
      renderActivePanelOnly();
      return;
    }

    if (el.closest('[data-dev-copy-vapid]')) {
      await copyToClipboard(draft.system.vapidPublicKey, 'تم نسخ مفتاح VAPID العام.');
      return;
    }

    // 9) أزرار الحفظ السحابي لكل قسم
    const saveBtn = el.closest('[data-dev-save]');
    if (saveBtn instanceof HTMLButtonElement) {
      const section = saveBtn.getAttribute('data-dev-save');
      if (section === 'branding') {
        await runSave(
          'branding',
          saveBtn,
          () => saveBrandingSettings(draft.branding),
          'تم حفظ الهوية والشعارات سحابياً بنجاح.'
        );
      } else if (section === 'templates-policy') {
        await runSave(
          'templates-policy',
          saveBtn,
          () => savePublicSiteAndFlags({ templatesPolicy: draft.templatesPolicy }),
          'تم اعتماد سياسة مكتبة القوالب للدفتر الأبيض والمونتاج.'
        );
      } else if (section === 'sections') {
        await runSave(
          'sections',
          saveBtn,
          () => saveSectionsSettings(draft.sections),
          'تم حفظ وترتيب أقسام الموقع بنجاح.'
        );
      } else if (section === 'fonts') {
        await runSave(
          'fonts',
          saveBtn,
          async () => {
            const saved = await saveFontsSettings(draft.fonts);
            draft.fonts = Array.isArray(saved.fonts) ? saved.fonts : draft.fonts;
            renderActivePanelOnly();
          },
          'تم حفظ وحقن الخطوط العربية المخصّصة بنجاح.'
        );
      } else if (section === 'emergency') {
        await runSave(
          'emergency',
          saveBtn,
          () => saveEmergencySettings(draft.emergency),
          draft.emergency.active
            ? 'تم تفعيل وضع الطوارئ التحريرية فوراً.'
            : 'تم حفظ وإيقاف وضع الطوارئ.'
        );
      } else if (section === 'ads') {
        await runSave(
          'ads',
          saveBtn,
          () => saveAdsSettings(draft.ads),
          'تم حفظ إعدادات الإعلانات والرعاية.'
        );
      } else if (section === 'system') {
        await runSave(
          'system',
          saveBtn,
          () =>
            savePublicSiteAndFlags({
              publicOrigin: draft.system.publicOrigin,
              studioOrigin: draft.system.studioOrigin,
              vapidPublicKey: draft.system.vapidPublicKey,
              secretChatEnabled: draft.system.secretChatEnabled,
              maintenanceMode: draft.system.maintenanceMode,
              templatesPolicy: draft.templatesPolicy,
            }),
          'تم حفظ إعدادات المنظومة ومفاتيح التشغيل بنجاح.'
        );
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderDeveloperView;

// === END OF js/views/developer/developer.js ===
