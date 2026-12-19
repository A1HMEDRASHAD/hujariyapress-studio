// =============================================================================
// استوديو الدفتر المطوّر — استوديو حجرية برس (Hujariya Press)
// الخطوة 1: دفتر أبيض حر بملء الشاشة + أدوات تنسيق كاملة + إدراج صور بالرابط أو الجهاز
// الخطوة 2: تفاصيل مرنة واختيارية بالكامل + لوحة إدارة الأقسام والفروع للإدارة
// الخطوة 3: محرر تصميم ثابت الشاشة بأسلوب PixelLab + Canva بلا قوالب مفروضة
//           إدراج صور بالرابط المباشر + مكتبة الشعارات السحابية بالاسم + شعار متكيّف تلقائي
//           طبقات حرة + إطار زجاجي + أقنعة هندسية + موارد SVG عصرية + قوالب تشاركية
// صفر إيموجي — أيقونات هندسية عبر Lucide والمتجهات النظيفة فقط
// =============================================================================

import {
  AUTHOR_VISIBILITY,
  DEFAULT_SECTIONS,
  DEFAULT_SUGGESTED_SOURCES,
  ORG_INFO,
  POST_STATUSES,
  POST_STATUS_META,
  STORAGE_KEYS,
  YEMEN_GOVERNORATES,
} from '../../config/constants.js';
import { goBack, setFullscreenMode } from '../../core/router.js';
import {
  formatSmartDateTimeAr,
  openSmartCalendar,
} from '../../core/smart-calendar.js';
import { createSmartSearchIndex } from '../../core/smart-search.js';
import {
  consumeModuleHandoff,
  getState,
  hasPermission,
  isAdmin,
  isForceReviewActive,
  markUnsavedChanges,
} from '../../core/state.js';
import {
  confirmAuthorNameReveal,
  confirmModal,
  escapeAttr,
  escapeHtml,
  formatBytesAr,
  formatRelativeTimeAr,
  iconHtml,
  normalizeToDate,
  promptModal,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import {
  uploadCanvasImage,
  uploadImageSmart,
} from '../../services/media-service.js';
import {
  calculateReadingStats,
  canCurrentUserPublishDirectly,
  getPostById,
  normalizeTags,
  renderBodyToSafeHtml,
  savePost,
} from '../../services/posts-service.js';
import {
  addCloudLogo,
  canCurrentUserDeleteSections,
  canCurrentUserManageLogos,
  canCurrentUserManageSections,
  deleteCloudLogo,
  loadCloudLogos,
  saveSectionsSettings,
} from '../../services/system-service.js';
import {
  downloadCanvasImage,
  ensureStudioFontReady,
  getAvailableTemplateFonts,
  getPreferredStudioFont,
  getUserHiddenTemplateIds,
  listStudioTemplates,
  removeTemplateSmart,
  restoreUserHiddenTemplates,
  saveNotebookStudioTemplate,
  setPreferredStudioFont,
  shareCanvasImage,
  toggleUserPinnedTemplate,
} from '../../services/templates-service.js';
import {
  clearAdaptiveDock,
  setAdaptiveDock,
  setAdaptiveDockCollapsed,
  setAdaptiveDockPopover,
  updateAdaptiveDock,
} from '../../shell/dock.js';
import {
  GLASS_FRAME_TINTS,
  MODERN_GRADIENT_PRESETS,
  MODERN_VECTOR_PACK,
  OVERLAY_MASK_SHAPES,
  STUDIO_SIZE_PRESETS,
  WATERMARK_BACKDROPS,
  WATERMARK_POSITIONS,
  buildVectorPreviewSvg,
  computeAdaptiveCanvasDimensions,
  computeMagneticSnap,
  createDefaultWatermark,
  createEmptyStudioScene,
  createImageLayer,
  createSceneFromCloudTemplate,
  createSceneHistory,
  createTextLayer,
  createVectorLayer,
  getVectorSpecById,
  hitTestStudioHitBoxes,
  normalizeStudioScene,
  probeExternalImageUrl,
  renderStudioSceneToCanvas,
} from './studio-engine.js';

const DOCK_ID = 'notebook';
const WATERMARK_PREF_PREFIX = 'hp_nb_watermark_pref_v1_';
const EDITOR_FONT_SIZES = Object.freeze([15, 17, 19, 22, 26]);
const TEXT_COLOR_SWATCHES = Object.freeze([
  '#1e161d',
  '#e11d48',
  '#0f766e',
  '#1d4ed8',
  '#b45309',
  '#6d28d9',
]);
const HIGHLIGHT_SWATCHES = Object.freeze([
  'transparent',
  '#ffe4e6',
  '#fef3c7',
  '#dcfce7',
  '#e0f2fe',
  '#f3e8ff',
]);
const STUDIO_SWATCHES = Object.freeze([
  '#ffffff',
  '#1e161d',
  '#e11d48',
  '#f43f5e',
  '#fde047',
  '#0f766e',
  '#0284c7',
  '#d97706',
]);

// =============================================================================
// 1. تحميل تنسيقات الدفتر وإدارة المسودة المحلية وتفضيل الشعار المتكيّف
// =============================================================================

function ensureNotebookStylesheet() {
  if (document.getElementById('hp-notebook-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-notebook-css';
  link.rel = 'stylesheet';
  link.href = './css/notebook.css';
  document.head.appendChild(link);
}

function getLocalDraftKey(uid, postId = '') {
  const safeUid = String(uid || 'anon').replace(/[^a-zA-Z0-9_-]/g, '');
  const scope = postId ? `post_${String(postId).replace(/[^a-zA-Z0-9_-]/g, '')}` : 'new';
  return `${STORAGE_KEYS.DRAFT_PREFIX}${safeUid}_${scope}`;
}

function readLocalDraft(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalDraft(key, draftData) {
  try {
    window.localStorage.setItem(
      key,
      JSON.stringify({
        ...draftData,
        savedAt: Date.now(),
      })
    );
    return true;
  } catch {
    return false;
  }
}

function removeLocalDraft(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // تجاهل
  }
}

function getWatermarkPrefKey(uid) {
  const safeUid = String(uid || 'anon').replace(/[^a-zA-Z0-9_-]/g, '');
  return `${WATERMARK_PREF_PREFIX}${safeUid}`;
}

function loadSavedWatermarkPref(uid) {
  try {
    const raw = window.localStorage.getItem(getWatermarkPrefKey(uid));
    if (!raw) return createDefaultWatermark();
    const parsed = JSON.parse(raw);
    return createDefaultWatermark(parsed);
  } catch {
    return createDefaultWatermark();
  }
}

function saveWatermarkPref(uid, watermark) {
  try {
    window.localStorage.setItem(
      getWatermarkPrefKey(uid),
      JSON.stringify(createDefaultWatermark(watermark))
    );
  } catch {
    // تجاهل
  }
}

/**
 * حالة افتراضية مرنة بالكامل: لا تفرض قسماً ولا تصنيفاً فرعياً ولا محافظة.
 */
function createEmptyFormState() {
  return {
    postId: '',
    status: POST_STATUSES.DRAFT,
    title: '',
    lead: '',
    body: '',
    richBodyHtml: '',
    editorFontSize: 17,
    sectionId: '',
    subcategory: '',
    governorateId: '',
    sourceLabel: '',
    tags: [],
    coverImageUrl: '',
    coverImageKey: '',
    coverImageSha256: '',
    coverImageCaption: '',
    youtubeUrl: '',
    coverImageMetaText: '',
    authorVisibility: AUTHOR_VISIBILITY.INSTITUTION,
    isBreaking: false,
    scheduledForIso: '',
    reviewNote: '',
    dossierId: '',
    liveCoverageId: '',
    contextLabel: '',
  };
}

function hasAnyContent(form) {
  return Boolean(
    String(form.title || '').trim() ||
      String(form.lead || '').trim() ||
      String(form.body || '').trim() ||
      String(form.coverImageUrl || '').trim() ||
      (Array.isArray(form.tags) && form.tags.length > 0)
  );
}

function autoResizeTextarea(textarea) {
  if (!(textarea instanceof HTMLTextAreaElement)) return;
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.max(48, textarea.scrollHeight)}px`;
}

// =============================================================================
// 2. التحويل النظيف بين المحرر الغني (contenteditable) ونص المنشور الآمن
// =============================================================================

function serializeInlineNodeToMd(node) {
  if (!node) return '';
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.nodeValue || '').replace(/\u00A0/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const tag = node.tagName.toUpperCase();
  if (tag === 'BR') return '\n';

  if (tag === 'IMG') {
    const src = (node.getAttribute('src') || '').trim();
    const alt = (node.getAttribute('alt') || '').replace(/[\[\]]/g, '').trim();
    return /^https?:\/\//i.test(src) ? `\n![${alt}](${src})\n` : '';
  }

  if (tag === 'A') {
    const href = (node.getAttribute('href') || '').trim();
    const label = Array.from(node.childNodes).map(serializeInlineNodeToMd).join('').trim();
    if (/^https?:\/\//i.test(href)) {
      return `[${label || href}](${href})`;
    }
    return label;
  }

  const inner = Array.from(node.childNodes).map(serializeInlineNodeToMd).join('');
  if ((tag === 'STRONG' || tag === 'B') && inner.trim()) {
    return `**${inner.trim()}**`;
  }
  return inner;
}

function editorDomToMarkdown(editorEl) {
  if (!editorEl) return '';
  const blocks = [];

  const processNode = (node) => {
    if (!node) return;

    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.nodeValue || '').replace(/\u00A0/g, ' ').trim();
      if (txt) blocks.push(txt);
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName.toUpperCase();

    if (tag === 'FIGURE') {
      const img = node.querySelector('img');
      const cap = node.querySelector('figcaption');
      const src = (img?.getAttribute('src') || '').trim();
      const caption = (cap?.textContent || img?.getAttribute('alt') || '')
        .replace(/[\[\]]/g, '')
        .trim();
      if (/^https?:\/\//i.test(src)) {
        blocks.push(`![${caption}](${src})`);
      }
      return;
    }

    if (tag === 'H2' || tag === 'H1') {
      const txt = Array.from(node.childNodes).map(serializeInlineNodeToMd).join('').trim();
      if (txt) blocks.push(`## ${txt}`);
      return;
    }

    if (tag === 'H3' || tag === 'H4') {
      const txt = Array.from(node.childNodes).map(serializeInlineNodeToMd).join('').trim();
      if (txt) blocks.push(`### ${txt}`);
      return;
    }

    if (tag === 'BLOCKQUOTE') {
      const txt = Array.from(node.childNodes).map(serializeInlineNodeToMd).join('').trim();
      if (txt) {
        txt.split('\n').forEach((line) => {
          const clean = line.trim();
          if (clean) blocks.push(`> ${clean}`);
        });
      }
      return;
    }

    if (tag === 'UL') {
      const items = Array.from(node.querySelectorAll(':scope > li'));
      items.forEach((li) => {
        const txt = Array.from(li.childNodes).map(serializeInlineNodeToMd).join('').trim();
        if (txt) blocks.push(`- ${txt}`);
      });
      return;
    }

    if (tag === 'OL') {
      const items = Array.from(node.querySelectorAll(':scope > li'));
      items.forEach((li, idx) => {
        const txt = Array.from(li.childNodes).map(serializeInlineNodeToMd).join('').trim();
        if (txt) blocks.push(`${idx + 1}. ${txt}`);
      });
      return;
    }

    if (node.classList.contains('nb-check-item')) {
      const textSpan = node.querySelector('.nb-check-text');
      const txt = (textSpan?.textContent || '').trim();
      if (txt) blocks.push(`- ${txt}`);
      return;
    }

    if (tag === 'HR') {
      blocks.push('---');
      return;
    }

    if (tag === 'P' || tag === 'DIV') {
      const hasBlockChild = Array.from(node.children).some((ch) =>
        ['P', 'DIV', 'H1', 'H2', 'H3', 'UL', 'OL', 'BLOCKQUOTE', 'FIGURE'].includes(
          ch.tagName.toUpperCase()
        )
      );
      if (hasBlockChild) {
        Array.from(node.childNodes).forEach(processNode);
        return;
      }

      const txt = Array.from(node.childNodes)
        .map(serializeInlineNodeToMd)
        .join('')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (txt) blocks.push(txt);
      return;
    }

    const fallbackTxt = serializeInlineNodeToMd(node).trim();
    if (fallbackTxt) blocks.push(fallbackTxt);
  };

  Array.from(editorEl.childNodes).forEach(processNode);
  return blocks.join('\n\n').trim();
}

function sanitizeRichEditorHtml(rawHtml = '') {
  const html = String(rawHtml || '').trim();
  if (!html) return '';

  const tpl = document.createElement('template');
  tpl.innerHTML = html;

  const forbidden = tpl.content.querySelectorAll('script, style, iframe, object, embed, form');
  forbidden.forEach((el) => el.remove());

  tpl.content.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  });

  return tpl.innerHTML;
}

function buildInitialEditorHtml(form) {
  if (form.richBodyHtml && form.richBodyHtml.trim()) {
    return sanitizeRichEditorHtml(form.richBodyHtml);
  }
  if (form.body && form.body.trim()) {
    return renderBodyToSafeHtml(form.body);
  }
  return '';
}

// =============================================================================
// 3. النوافذ السفلية الزجاجية المخصّصة (الروابط + الشعارات + الأقسام + القوالب)
// =============================================================================

function mountGlassSheet({ title = '', icon = 'sliders-horizontal', bodyHtml = '', footHtml = '' }) {
  const host = document.getElementById('modal-root') || document.body;
  const backdrop = document.createElement('div');
  backdrop.className = 'nb-sheet-backdrop';
  backdrop.innerHTML = `
    <div class="nb-sheet-panel" role="dialog" aria-modal="true" aria-label="${escapeAttr(title)}">
      <div class="nb-sheet-handle" aria-hidden="true"></div>
      <div class="nb-sheet-head">
        <h3 class="nb-sheet-title">
          ${iconHtml(icon, 'hp-icon hp-icon-sm')}
          <span>${escapeHtml(title)}</span>
        </h3>
        <button type="button" class="nb-top-icon-btn" data-sheet-close aria-label="إغلاق">
          ${iconHtml('x', 'hp-icon hp-icon-sm')}
        </button>
      </div>
      ${bodyHtml}
      ${footHtml ? `<div class="nb-sheet-foot">${footHtml}</div>` : ''}
    </div>
  `;

  host.appendChild(backdrop);
  renderIcons(backdrop);

  const wasLocked = document.body.classList.contains('hp-scroll-locked');
  if (!wasLocked) document.body.classList.add('hp-scroll-locked');

  let closed = false;
  const close = (onClosed) => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onEsc);
    backdrop.remove();
    if (!wasLocked) document.body.classList.remove('hp-scroll-locked');
    if (typeof onClosed === 'function') onClosed();
  };

  const onEsc = (ev) => {
    if (ev.key === 'Escape') {
      if (document.querySelector('#modal-root .hp-modal-backdrop')) return;
      backdrop.dispatchEvent(new CustomEvent('nb-sheet-dismiss'));
    }
  };
  window.addEventListener('keydown', onEsc);

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) {
      backdrop.dispatchEvent(new CustomEvent('nb-sheet-dismiss'));
      return;
    }
    const closeBtn = ev.target instanceof Element ? ev.target.closest('[data-sheet-close]') : null;
    if (closeBtn) {
      backdrop.dispatchEvent(new CustomEvent('nb-sheet-dismiss'));
    }
  });

  return { backdrop, close };
}

/**
 * قائمة اختيار زجاجية مخصّصة ببحث فوري (تدعم عرض مصغّرات الشعارات والخطوط).
 */
function openGlassPickerSheet({
  title = 'اختر من القائمة',
  icon = 'list',
  options = [],
  selectedValue = '',
  searchable = false,
  searchPlaceholder = 'ابحث سريعاً...',
}) {
  return new Promise((resolve) => {
    let query = '';
    const searchHtml = searchable
      ? `
        <div class="nb-sheet-search-wrap">
          <div class="nb-sheet-search-box">
            <span class="nb-sheet-search-ico">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
            <input
              type="search"
              class="nb-sheet-search"
              data-picker-search
              placeholder="${escapeAttr(searchPlaceholder)}"
              autocomplete="off"
            >
          </div>
        </div>
      `
      : '';

    const { backdrop, close } = mountGlassSheet({
      title,
      icon,
      bodyHtml: `${searchHtml}<div class="nb-sheet-body" data-picker-list></div>`,
    });

    const listEl = backdrop.querySelector('[data-picker-list]');
    const searchInput = backdrop.querySelector('[data-picker-search]');

    const finish = (val) => {
      close(() => resolve(val));
    };

    const renderOptions = () => {
      if (!listEl) return;
      const q = query.trim().toLowerCase();
      const filtered = q
        ? options.filter((opt) => {
            const hay = `${opt.label || ''} ${opt.sub || ''} ${opt.badge || ''}`.toLowerCase();
            return hay.includes(q);
          })
        : options;

      if (filtered.length === 0) {
        listEl.innerHTML = `
          <div class="nb-tpl-empty" style="padding:18px;">
            <span>لا توجد نتائج مطابقة لعبارة «${escapeHtml(query)}».</span>
          </div>
        `;
        return;
      }

      listEl.innerHTML = filtered
        .map((opt) => {
          const isSel = String(opt.value) === String(selectedValue);
          const fontStyle = opt.previewFont ? `font-family:${escapeAttr(opt.previewFont)};` : '';
          const thumbHtml = opt.thumbUrl
            ? `<span class="nb-layer-thumb" style="background:#f8f5f6;"><img src="${escapeAttr(opt.thumbUrl)}" alt="" style="object-fit:contain;padding:3px;"></span>`
            : '';
          return `
            <button
              type="button"
              class="nb-sheet-option ${isSel ? 'is-selected' : ''}"
              data-picker-val="${escapeAttr(opt.value)}"
            >
              ${thumbHtml}
              <span class="nb-sheet-option-main">
                <span class="nb-sheet-option-title" style="${fontStyle}">${escapeHtml(opt.label)}</span>
                ${
                  opt.sub
                    ? `<span class="nb-sheet-option-sub">${escapeHtml(opt.sub)}</span>`
                    : ''
                }
              </span>
              ${opt.badge ? `<span class="nb-sheet-badge">${escapeHtml(opt.badge)}</span>` : ''}
              ${
                isSel
                  ? `<span class="nb-sheet-check">${iconHtml('check', 'hp-icon hp-icon-sm')}</span>`
                  : ''
              }
            </button>
          `;
        })
        .join('');
      renderIcons(listEl);
    };

    renderOptions();

    if (searchInput instanceof HTMLInputElement) {
      searchInput.addEventListener('input', () => {
        query = searchInput.value;
        renderOptions();
      });
      window.setTimeout(() => searchInput.focus(), 80);
    }

    listEl?.addEventListener('click', (ev) => {
      const btn = ev.target instanceof Element ? ev.target.closest('[data-picker-val]') : null;
      if (!btn) return;
      finish(btn.getAttribute('data-picker-val'));
    });

    backdrop.addEventListener('nb-sheet-dismiss', () => finish(null));
  });
}

/**
 * نافذة إدراج صورة عبر رابط مباشر (للمصمم ولوكلاء المهام) مع معاينة حية وفحص CORS وتكييف المقاس.
 */
function openImageUrlModalSheet({
  title = 'إدراج صورة عبر رابط مباشر',
  confirmLabel = 'إدراج الصورة',
  showFitCanvasOption = false,
  defaultFitCanvas = true,
  allowDirectCoverOption = false,
  showCaptionInput = false,
  initialUrl = '',
} = {}) {
  return new Promise((resolve) => {
    let fitCanvas = Boolean(showFitCanvasOption && defaultFitCanvas);
    let lastProbe = null;
    let isProbing = false;

    const { backdrop, close } = mountGlassSheet({
      title,
      icon: 'link-2',
      bodyHtml: `
        <div class="nb-sheet-body">
          <div class="nb-field">
            <label class="nb-label" for="nb-img-url-input">رابط الصورة المباشر (HTTPS)</label>
            <div class="nb-sec-add-box">
              <input
                id="nb-img-url-input"
                type="url"
                dir="ltr"
                class="nb-input"
                value="${escapeAttr(initialUrl)}"
                placeholder="https://example.com/photo.jpg"
                autocomplete="off"
              >
              <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-url-probe style="min-height:42px;">
                ${iconHtml('eye', 'hp-icon hp-icon-sm')}
                <span>معاينة</span>
              </button>
            </div>
          </div>

          ${
            showCaptionInput
              ? `
                <div class="nb-field">
                  <label class="nb-label" for="nb-img-url-caption">وصف الصورة أسفلها (اختياري)</label>
                  <input
                    id="nb-img-url-caption"
                    type="text"
                    class="nb-input"
                    maxlength="200"
                    placeholder="تعليق قصير يظهر أسفل الصورة"
                  >
                </div>
              `
              : ''
          }

          ${
            showFitCanvasOption
              ? `
                <div class="nb-switch-row ${fitCanvas ? 'is-highlighted' : ''}" data-url-fit-row>
                  <div>
                    <div class="nb-switch-title">
                      ${iconHtml('maximize-2', 'hp-icon hp-icon-sm')}
                      <span>تكييف مقاس اللوحة تلقائياً مع الصورة</span>
                    </div>
                    <div class="nb-switch-desc">يضبط أبعاد التصميم لتطابق نسبة الصورة دون قص، ويتكيّف الشعار معها تلقائياً.</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="nb-switch"
                    data-url-fit-switch
                    aria-checked="${fitCanvas ? 'true' : 'false'}"
                  ></button>
                </div>
              `
              : ''
          }

          <div data-url-preview-slot></div>
        </div>
      `,
      footHtml: `
        <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-sheet-close>إلغاء</button>
        ${
          allowDirectCoverOption
            ? `
              <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-url-submit="direct-cover" hidden>
                ${iconHtml('link', 'hp-icon hp-icon-sm')}
                <span>غلاف مباشر بالرابط</span>
              </button>
            `
            : ''
        }
        <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-url-submit="apply">
          ${iconHtml('check', 'hp-icon hp-icon-sm')}
          <span>${escapeHtml(confirmLabel)}</span>
        </button>
      `,
    });

    const urlInput = backdrop.querySelector('#nb-img-url-input');
    const captionInput = backdrop.querySelector('#nb-img-url-caption');
    const previewSlot = backdrop.querySelector('[data-url-preview-slot]');
    const probeBtn = backdrop.querySelector('[data-url-probe]');
    const directCoverBtn = backdrop.querySelector('[data-url-submit="direct-cover"]');
    const finish = (val) => close(() => resolve(val));

    const renderProbeResult = () => {
      if (!previewSlot) return;
      if (!lastProbe) {
        previewSlot.innerHTML = '';
        if (directCoverBtn instanceof HTMLElement) directCoverBtn.hidden = true;
        return;
      }

      if (!lastProbe.ok) {
        previewSlot.innerHTML = `
          <div class="nb-governance-pill" style="background:var(--hp-danger-bg,#fef2f2);border-color:rgba(220,38,38,0.24);color:#991b1b;">
            ${iconHtml('alert-circle', 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(lastProbe.error)}</span>
          </div>
        `;
        renderIcons(previewSlot);
        if (directCoverBtn instanceof HTMLElement) directCoverBtn.hidden = true;
        return;
      }

      const corsBanner = lastProbe.corsOk
        ? `
          <div class="nb-governance-pill" style="background:var(--hp-success-bg,#ecfdf5);border-color:rgba(5,150,105,0.28);color:#065f46;">
            ${iconHtml('check-circle-2', 'hp-icon hp-icon-sm')}
            <span>الصورة صالحة (${lastProbe.width}×${lastProbe.height}) وجاهزة للتعديل وختم الشعار والتصدير.</span>
          </div>
        `
        : `
          <div class="nb-governance-pill">
            ${iconHtml('shield-alert', 'hp-icon hp-icon-sm')}
            <span>الصورة صالحة (${lastProbe.width}×${lastProbe.height}) لكن موقعها الخارجي يمنع التصدير عبر اللوحة؛ يمكنك اعتمادها كغلاف مباشر برابطها أو إدراجها للمعاينة.</span>
          </div>
        `;

      previewSlot.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="border-radius:16px;overflow:hidden;border:1px solid rgba(225,29,72,0.16);background:#f8f5f6;max-height:190px;display:flex;align-items:center;justify-content:center;">
            <img src="${escapeAttr(lastProbe.url)}" alt="معاينة الصورة" style="max-width:100%;max-height:190px;object-fit:contain;display:block;">
          </div>
          ${corsBanner}
        </div>
      `;
      renderIcons(previewSlot);

      if (directCoverBtn instanceof HTMLElement) {
        directCoverBtn.hidden = !allowDirectCoverOption || lastProbe.corsOk;
      }
    };

    const runProbe = async () => {
      if (!(urlInput instanceof HTMLInputElement) || isProbing) return null;
      const raw = urlInput.value.trim();
      if (!raw) {
        showToast('الصق رابط الصورة المباشر أولاً.', { type: 'warning' });
        urlInput.focus();
        return null;
      }

      isProbing = true;
      if (probeBtn instanceof HTMLButtonElement) setButtonBusy(probeBtn, true, 'فحص...');
      try {
        lastProbe = await probeExternalImageUrl(raw);
        renderProbeResult();
        return lastProbe;
      } finally {
        isProbing = false;
        if (probeBtn instanceof HTMLButtonElement) setButtonBusy(probeBtn, false);
      }
    };

    if (urlInput instanceof HTMLInputElement) {
      urlInput.addEventListener('input', () => {
        if (lastProbe && lastProbe.url !== urlInput.value.trim()) {
          lastProbe = null;
          renderProbeResult();
        }
      });
      urlInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          runProbe();
        }
      });
      window.setTimeout(() => urlInput.focus(), 80);
      if (initialUrl) runProbe();
    }

    backdrop.addEventListener('click', async (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target || isProbing) return;

      if (target.closest('[data-url-probe]')) {
        await runProbe();
        return;
      }

      const fitSw = target.closest('[data-url-fit-switch]');
      if (fitSw instanceof HTMLButtonElement) {
        fitCanvas = !fitCanvas;
        fitSw.setAttribute('aria-checked', fitCanvas ? 'true' : 'false');
        const row = backdrop.querySelector('[data-url-fit-row]');
        if (row) row.classList.toggle('is-highlighted', fitCanvas);
        return;
      }

      const subBtn = target.closest('[data-url-submit]');
      if (subBtn instanceof HTMLButtonElement) {
        const mode = subBtn.getAttribute('data-url-submit') || 'apply';
        const currentUrl = urlInput instanceof HTMLInputElement ? urlInput.value.trim() : '';
        if (!currentUrl) {
          showToast('الصق رابط الصورة المباشر أولاً.', { type: 'warning' });
          if (urlInput instanceof HTMLInputElement) urlInput.focus();
          return;
        }

        let probe = lastProbe && lastProbe.url === currentUrl ? lastProbe : null;
        if (!probe) {
          setButtonBusy(subBtn, true, 'جارٍ التحقق...');
          probe = await runProbe();
          setButtonBusy(subBtn, false);
        }

        if (!probe || !probe.ok) {
          showToast(probe?.error || 'الرابط لا يشير إلى صورة صالحة.', { type: 'error' });
          return;
        }

        finish({
          url: probe.url,
          width: probe.width,
          height: probe.height,
          corsOk: probe.corsOk,
          fitCanvas,
          directCover: mode === 'direct-cover',
          caption: captionInput instanceof HTMLInputElement ? captionInput.value.trim() : '',
        });
      }
    });

    backdrop.addEventListener('nb-sheet-dismiss', () => finish(null));
  });
}

/**
 * لوحة إدارة مكتبة الشعارات السحابية المسماة:
 * - يضيف المدير/المطور أي عدد من الشعارات ويسمّي كل شعار (برفع ملف PNG شفاف إلى R2 أو برابط مباشر).
 * - يظهر كل شعار باسمه ليختاره الصحفي أو وكيل المهام فوراً.
 */
function openLogosManagerSheet({
  initialLogos = [],
  activeLogoId = '',
  canManage = false,
} = {}) {
  return new Promise((resolve) => {
    let logos = Array.isArray(initialLogos) ? [...initialLogos] : [];
    let pickedFile = null;
    let pickedFilePreview = '';
    let isBusy = false;

    const { backdrop, close } = mountGlassSheet({
      title: 'مكتبة الشعارات السحابية',
      icon: 'award',
      bodyHtml: `
        <div class="nb-sheet-body">
          <div class="nb-sec-role-banner">
            ${iconHtml(canManage ? 'shield-check' : 'award', 'hp-icon hp-icon-sm')}
            <span>
              ${
                canManage
                  ? 'أضف شعاراتك وسمّ كل شعار باسمه ليُحفظ سحابياً؛ يمكن اختيار أي شعار بالاسم ويتكيّف تلقائياً مع مقاس أي صورة.'
                  : 'اختر الشعار المطلوب بالاسم من المكتبة السحابية ليتكيّف تلقائياً مع مقاس صورتك.'
              }
            </span>
          </div>

          ${
            canManage
              ? `
                <div class="nb-sec-item-card">
                  <div class="nb-field">
                    <label class="nb-label" for="nb-logo-name-input">اسم الشعار الجديد (للتمييز والبحث)</label>
                    <input
                      id="nb-logo-name-input"
                      type="text"
                      class="nb-input"
                      maxlength="60"
                      placeholder="مثال: شعار حجرية الأبيض، شعار الاقتصاد، شعار عاجل..."
                    >
                  </div>

                  <div class="nb-field">
                    <label class="nb-label" for="nb-logo-url-input">ملف الشعار (PNG شفاف) أو رابط مباشر</label>
                    <div class="nb-h-strip">
                      <button type="button" class="nb-chip-btn is-active" data-logo-act="pick-file">
                        ${iconHtml('upload', 'hp-icon hp-icon-sm')}
                        <span data-logo-file-label>اختيار ملف شعار من الجهاز</span>
                      </button>
                      <button type="button" class="nb-chip-btn" data-logo-act="clear-file" hidden data-logo-clear-file>
                        ${iconHtml('x', 'hp-icon hp-icon-sm')}
                        <span>إزالة الملف</span>
                      </button>
                    </div>
                    <input
                      id="nb-logo-url-input"
                      type="url"
                      dir="ltr"
                      class="nb-input"
                      placeholder="أو الصق رابط شعار مباشر https://..."
                      autocomplete="off"
                    >
                    <input type="file" id="nb-logo-file-input" accept="image/png,image/webp,image/svg+xml,image/*" hidden>
                  </div>

                  <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-logo-act="save-new">
                    ${iconHtml('cloud-upload', 'hp-icon hp-icon-sm')}
                    <span>حفظ الشعار في السحابة</span>
                  </button>
                </div>
              `
              : ''
          }

          <div class="nb-layers-list" data-logos-list></div>
        </div>
      `,
      footHtml: `
        <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-sheet-close>إغلاق</button>
      `,
    });

    const listEl = backdrop.querySelector('[data-logos-list]');
    const nameInput = backdrop.querySelector('#nb-logo-name-input');
    const urlInput = backdrop.querySelector('#nb-logo-url-input');
    const fileInput = backdrop.querySelector('#nb-logo-file-input');
    const fileLabel = backdrop.querySelector('[data-logo-file-label]');
    const clearFileBtn = backdrop.querySelector('[data-logo-clear-file]');

    const revokePreview = () => {
      if (pickedFilePreview) {
        try {
          URL.revokeObjectURL(pickedFilePreview);
        } catch {
          // تجاهل
        }
        pickedFilePreview = '';
      }
    };

    const finish = (result) => {
      revokePreview();
      close(() => resolve(result));
    };

    const renderLogosList = () => {
      if (!listEl) return;
      if (logos.length === 0) {
        listEl.innerHTML = `
          <div class="nb-tpl-empty" style="padding:16px;">
            <span>لا توجد شعارات محفوظة سحابياً بعد.${
              canManage ? ' أضف أول شعار وسمّه بالأعلى.' : ''
            }</span>
          </div>
        `;
        return;
      }

      listEl.innerHTML = logos
        .map((logo) => {
          const isSel = logo.id === activeLogoId;
          return `
            <div class="nb-layer-row ${isSel ? 'is-selected' : ''}" data-logo-select="${escapeAttr(logo.id)}">
              <span class="nb-layer-thumb" style="background:#f4f1f3;">
                <img src="${escapeAttr(logo.url)}" alt="${escapeAttr(logo.name)}" style="object-fit:contain;padding:3px;">
              </span>
              <div class="nb-layer-meta">
                <span class="nb-layer-name">${escapeHtml(logo.name)}</span>
                <span class="nb-layer-sub">${isSel ? 'الشعار المعتمد حالياً' : 'اضغط لاختيار واعتماد هذا الشعار'}</span>
              </div>
              <div class="nb-layer-actions">
                <button
                  type="button"
                  class="nb-layer-btn ${isSel ? 'is-locked' : ''}"
                  data-logo-select="${escapeAttr(logo.id)}"
                  title="اختيار هذا الشعار"
                >${iconHtml('check', 'hp-icon hp-icon-sm')}</button>
                ${
                  canManage
                    ? `
                      <button
                        type="button"
                        class="nb-layer-btn is-danger"
                        data-logo-del="${escapeAttr(logo.id)}"
                        title="حذف الشعار سحابياً"
                      >${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>
                    `
                    : ''
                }
              </div>
            </div>
          `;
        })
        .join('');
      renderIcons(listEl);
    };

    renderLogosList();

    if (fileInput instanceof HTMLInputElement) {
      fileInput.addEventListener('change', () => {
        const f = fileInput.files?.[0] || null;
        fileInput.value = '';
        if (!f) return;
        revokePreview();
        pickedFile = f;
        pickedFilePreview = URL.createObjectURL(f);
        if (fileLabel) fileLabel.textContent = f.name.slice(0, 28);
        if (clearFileBtn instanceof HTMLElement) clearFileBtn.hidden = false;
        if (nameInput instanceof HTMLInputElement && !nameInput.value.trim()) {
          nameInput.value = f.name.replace(/\.[^.]+$/, '').slice(0, 48);
        }
      });
    }

    backdrop.addEventListener('click', async (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target || isBusy) return;

      const actBtn = target.closest('[data-logo-act]');
      if (actBtn instanceof HTMLButtonElement) {
        const act = actBtn.getAttribute('data-logo-act');
        if (act === 'pick-file') {
          if (fileInput instanceof HTMLInputElement) fileInput.click();
          return;
        }
        if (act === 'clear-file') {
          revokePreview();
          pickedFile = null;
          if (fileLabel) fileLabel.textContent = 'اختيار ملف شعار من الجهاز';
          if (clearFileBtn instanceof HTMLElement) clearFileBtn.hidden = true;
          return;
        }
        if (act === 'save-new') {
          const cleanName = nameInput instanceof HTMLInputElement ? nameInput.value.trim() : '';
          const cleanUrl = urlInput instanceof HTMLInputElement ? urlInput.value.trim() : '';
          if (cleanName.length < 2) {
            showToast('اكتب اسماً واضحاً للشعار أولاً.', { type: 'warning' });
            if (nameInput instanceof HTMLInputElement) nameInput.focus();
            return;
          }
          if (!pickedFile && !/^https?:\/\//i.test(cleanUrl)) {
            showToast('اختر ملف شعار من جهازك أو الصق رابطاً مباشراً يبدأ بـ https://.', {
              type: 'warning',
            });
            return;
          }

          const ok = await confirmModal({
            title: 'تأكيد حفظ الشعار سحابياً',
            icon: 'cloud-upload',
            tone: 'info',
            message: `هل أنت متأكد من حفظ الشعار باسم «${cleanName}» وإتاحته للاختيار في استوديو التصميم؟`,
            confirmText: 'نعم، حفظ الشعار',
            cancelText: 'إلغاء',
          });
          if (!ok) return;

          isBusy = true;
          setButtonBusy(actBtn, true, 'جارٍ الحفظ...');
          try {
            const res = await addCloudLogo({
              name: cleanName,
              file: pickedFile,
              url: pickedFile ? '' : cleanUrl,
            });
            logos = res.logos;
            activeLogoId = res.logo.id;
            revokePreview();
            pickedFile = null;
            if (nameInput instanceof HTMLInputElement) nameInput.value = '';
            if (urlInput instanceof HTMLInputElement) urlInput.value = '';
            if (fileLabel) fileLabel.textContent = 'اختيار ملف شعار من الجهاز';
            if (clearFileBtn instanceof HTMLElement) clearFileBtn.hidden = true;
            renderLogosList();
            showToast(`تم حفظ الشعار «${res.logo.name}» واعتماده بنجاح.`, {
              type: 'success',
              duration: 3400,
            });
            finish({ logos, selectedLogo: res.logo });
          } catch (err) {
            showToast(err?.message || 'تعذّر حفظ الشعار سحابياً.', {
              type: 'error',
              duration: 5000,
            });
          } finally {
            isBusy = false;
            setButtonBusy(actBtn, false);
          }
          return;
        }
      }

      const delBtn = target.closest('[data-logo-del]');
      if (delBtn instanceof HTMLButtonElement && canManage) {
        const id = delBtn.getAttribute('data-logo-del') || '';
        const targetLogo = logos.find((l) => l.id === id);
        if (!targetLogo) return;

        const ok = await confirmModal({
          title: 'حذف الشعار سحابياً',
          icon: 'trash-2',
          tone: 'danger',
          message: `هل أنت متأكد من حذف الشعار «${targetLogo.name}» من المكتبة السحابية؟`,
          confirmText: 'حذف الشعار',
          cancelText: 'إلغاء',
        });
        if (!ok) return;

        isBusy = true;
        try {
          const res = await deleteCloudLogo(id);
          logos = res.logos;
          if (activeLogoId === id) activeLogoId = '';
          renderLogosList();
          showToast(`تم حذف الشعار «${targetLogo.name}».`, { type: 'success', duration: 2800 });
        } catch (err) {
          showToast(err?.message || 'تعذّر حذف الشعار.', { type: 'error' });
        } finally {
          isBusy = false;
        }
        return;
      }

      const selEl = target.closest('[data-logo-select]');
      if (selEl) {
        const id = selEl.getAttribute('data-logo-select') || '';
        const found = logos.find((l) => l.id === id);
        if (found) {
          finish({ logos, selectedLogo: found });
        }
      }
    });

    backdrop.addEventListener('nb-sheet-dismiss', () => {
      if (isBusy) return;
      finish({ logos, selectedLogo: null });
    });
  });
}

/**
 * لوحة إدارة الأقسام والفروع المستقلة (للإدارة المخوّلة فقط — تعمل دون الحاجة لنشر منشور):
 * - إنشاء وتعديل الأقسام والفروع للإدارة (المطور / مدير التحرير / صاحب صلاحية canManageSections).
 * - حذف الأقسام والفروع محصور بحساب مطور المنصة فقط.
 * - تأكيدات زجاجية صريحة قبل كل إضافة أو تعديل أو حذف أو حفظ.
 */
function openSectionsManagerSheet({ initialSections = [], canDelete = false } = {}) {
  return new Promise((resolve) => {
    const draftSections = initialSections.map((sec, idx) => ({
      id: String(sec?.id || `sec_${Date.now().toString(36)}_${idx}`),
      name: String(sec?.name || '').trim(),
      icon: String(sec?.icon || 'folder').trim(),
      visible: sec?.visible !== false,
      order: idx,
      subcategories: Array.isArray(sec?.subcategories)
        ? sec.subcategories.map((s) => String(s || '').trim()).filter(Boolean)
        : [],
    }));

    let hasUnsaved = false;
    let isSaving = false;
    let isConfirmingClose = false;

    const { backdrop, close } = mountGlassSheet({
      title: 'إدارة الأقسام والتصنيفات الفرعية',
      icon: 'sliders-horizontal',
      bodyHtml: `
        <div class="nb-sheet-body" data-sec-mgr-body>
          <div class="nb-sec-role-banner">
            ${iconHtml(canDelete ? 'shield-check' : 'briefcase', 'hp-icon hp-icon-sm')}
            <span>
              ${
                canDelete
                  ? 'صلاحية مطور المنصة: يمكنك إنشاء وتعديل وحذف الأقسام والفروع وحفظها فوراً دون الحاجة لنشر أي منشور.'
                  : 'صلاحية إدارية: يمكنك إنشاء أقسام وفروع جديدة وتعديل أسمائها وحفظها فوراً. الحذف محصور بمطور المنصة فقط.'
              }
            </span>
          </div>

          <div class="nb-sec-add-box">
            <input
              id="nb-new-sec-input"
              type="text"
              class="nb-input"
              maxlength="48"
              placeholder="اسم قسم جديد (مثل: التقنية، الثقافة، الاقتصاد...)"
            >
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-sec-act="add-section">
              ${iconHtml('plus', 'hp-icon hp-icon-sm')}
              <span>إضافة قسم</span>
            </button>
          </div>

          <div class="nb-sec-mgr-list" data-sec-mgr-list></div>
        </div>
      `,
      footHtml: `
        <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-sheet-close>إغلاق</button>
        <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-sec-act="save-all">
          ${iconHtml('save', 'hp-icon hp-icon-sm')}
          <span>حفظ الإعدادات</span>
        </button>
      `,
    });

    const listEl = backdrop.querySelector('[data-sec-mgr-list]');
    const newSecInput = backdrop.querySelector('#nb-new-sec-input');
    const saveAllBtn = backdrop.querySelector('[data-sec-act="save-all"]');

    const finish = (savedSections) => {
      close(() => resolve(savedSections));
    };

    const syncSaveBtnState = () => {
      if (!(saveAllBtn instanceof HTMLButtonElement)) return;
      saveAllBtn.disabled = isSaving;
    };

    const renderList = () => {
      if (!listEl) return;
      if (draftSections.length === 0) {
        listEl.innerHTML = `
          <div class="nb-tpl-empty" style="padding:18px;">
            <span>لا توجد أقسام حالياً؛ أضف قسماً جديداً من الحقل أعلاه.</span>
          </div>
        `;
        return;
      }

      listEl.innerHTML = draftSections
        .map((sec, secIdx) => {
          const subsHtml =
            sec.subcategories.length > 0
              ? sec.subcategories
                  .map(
                    (sub, subIdx) => `
                      <span class="nb-sec-sub-chip">
                        <span>${escapeHtml(sub)}</span>
                        <button
                          type="button"
                          class="nb-sec-sub-act"
                          data-sub-edit="${secIdx}:${subIdx}"
                          title="تعديل اسم الفرع"
                          aria-label="تعديل الفرع ${escapeAttr(sub)}"
                        >${iconHtml('pencil', 'hp-icon hp-icon-sm')}</button>
                        ${
                          canDelete
                            ? `
                              <button
                                type="button"
                                class="nb-sec-sub-act is-danger"
                                data-sub-del="${secIdx}:${subIdx}"
                                title="حذف الفرع (للمطور فقط)"
                                aria-label="حذف الفرع ${escapeAttr(sub)}"
                              >${iconHtml('x', 'hp-icon hp-icon-sm')}</button>
                            `
                            : ''
                        }
                      </span>
                    `
                  )
                  .join('')
              : '<span style="font-size:0.73rem;color:var(--hp-ink-muted);">لا توجد فروع بعد — يمكنك إضافة فروع أو استخدام القسم مباشرة.</span>';

          return `
            <div class="nb-sec-item-card">
              <div class="nb-sec-item-head">
                <div class="nb-sec-item-title-wrap">
                  <span class="nb-picker-ico" style="width:28px;height:28px;">${iconHtml('folder', 'hp-icon hp-icon-sm')}</span>
                  <span class="nb-sec-item-name">${escapeHtml(sec.name)}</span>
                  <span class="nb-sheet-badge">${sec.subcategories.length} فرع</span>
                </div>
                <div class="nb-sec-item-actions">
                  <button
                    type="button"
                    class="nb-layer-btn"
                    data-sec-edit="${secIdx}"
                    title="تعديل اسم القسم"
                    aria-label="تعديل اسم القسم ${escapeAttr(sec.name)}"
                  >${iconHtml('pencil', 'hp-icon hp-icon-sm')}</button>
                  ${
                    canDelete
                      ? `
                        <button
                          type="button"
                          class="nb-layer-btn is-danger"
                          data-sec-del="${secIdx}"
                          title="حذف القسم نهائياً (للمطور فقط)"
                          aria-label="حذف القسم ${escapeAttr(sec.name)}"
                        >${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>
                      `
                      : ''
                  }
                </div>
              </div>

              <div class="nb-sec-subs-wrap">${subsHtml}</div>

              <div class="nb-sec-sub-add-row">
                <input
                  type="text"
                  class="nb-sec-sub-input"
                  maxlength="48"
                  data-sub-input="${secIdx}"
                  placeholder="أضف تصنيفاً فرعياً داخل «${escapeAttr(sec.name)}»..."
                >
                <button
                  type="button"
                  class="hp-btn hp-btn-soft hp-btn-sm"
                  style="min-height:36px;padding:0 11px;"
                  data-sub-add="${secIdx}"
                >
                  ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                  <span>فرع</span>
                </button>
              </div>
            </div>
          `;
        })
        .join('');

      renderIcons(listEl);
    };

    renderList();
    syncSaveBtnState();

    const handleAddSection = async () => {
      if (!(newSecInput instanceof HTMLInputElement)) return;
      const cleanName = newSecInput.value.trim().slice(0, 48);
      if (cleanName.length < 2) {
        showToast('اكتب اسم القسم الجديد أولاً (حرفين على الأقل).', { type: 'warning' });
        newSecInput.focus();
        return;
      }
      if (draftSections.some((s) => s.name.toLowerCase() === cleanName.toLowerCase())) {
        showToast('يوجد قسم مسجل بنفس هذا الاسم مسبقاً.', { type: 'warning' });
        return;
      }

      const ok = await confirmModal({
        title: 'تأكيد إضافة قسم جديد',
        icon: 'folder-plus',
        tone: 'info',
        message: `هل أنت متأكد من إضافة القسم الجديد «${cleanName}» إلى قائمة أقسام المنصة؟`,
        confirmText: 'نعم، إضافة القسم',
        cancelText: 'إلغاء',
      });
      if (!ok) return;

      draftSections.push({
        id: `sec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        name: cleanName,
        icon: 'folder',
        visible: true,
        order: draftSections.length,
        subcategories: [],
      });
      newSecInput.value = '';
      hasUnsaved = true;
      renderList();
      showToast(`أُضيف القسم «${cleanName}»؛ اضغط «حفظ الإعدادات» لاعتماده سحابياً.`, {
        type: 'info',
        duration: 2800,
      });
    };

    const handleAddSubcategory = async (secIdx) => {
      const sec = draftSections[secIdx];
      if (!sec) return;
      const inp = backdrop.querySelector(`[data-sub-input="${secIdx}"]`);
      if (!(inp instanceof HTMLInputElement)) return;
      const cleanSub = inp.value.trim().slice(0, 48);
      if (cleanSub.length < 2) {
        showToast('اكتب اسم التصنيف الفرعي أولاً.', { type: 'warning' });
        inp.focus();
        return;
      }
      if (sec.subcategories.some((s) => s.toLowerCase() === cleanSub.toLowerCase())) {
        showToast('هذا التصنيف الفرعي موجود بالفعل داخل القسم.', { type: 'warning' });
        return;
      }

      const ok = await confirmModal({
        title: 'تأكيد إضافة تصنيف فرعي',
        icon: 'tag',
        tone: 'info',
        message: `هل أنت متأكد من إضافة التصنيف الفرعي «${cleanSub}» داخل قسم «${sec.name}»؟`,
        confirmText: 'نعم، إضافة الفرع',
        cancelText: 'إلغاء',
      });
      if (!ok) return;

      sec.subcategories.push(cleanSub);
      hasUnsaved = true;
      renderList();
      showToast(`أُضيف الفرع «${cleanSub}»؛ لا تنسَ الضغط على «حفظ الإعدادات».`, {
        type: 'info',
        duration: 2600,
      });
    };

    backdrop.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      const target = ev.target;
      if (target instanceof HTMLInputElement && target.id === 'nb-new-sec-input') {
        ev.preventDefault();
        handleAddSection();
      } else if (target instanceof HTMLInputElement && target.hasAttribute('data-sub-input')) {
        ev.preventDefault();
        const idx = Number.parseInt(target.getAttribute('data-sub-input') || '-1', 10);
        if (idx >= 0) handleAddSubcategory(idx);
      }
    });

    backdrop.addEventListener('click', async (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target || isSaving) return;

      const secAct = target.closest('[data-sec-act]');
      if (secAct instanceof HTMLButtonElement) {
        const act = secAct.getAttribute('data-sec-act');
        if (act === 'add-section') {
          await handleAddSection();
          return;
        }
        if (act === 'save-all') {
          const ok = await confirmModal({
            title: 'تأكيد حفظ إعدادات الأقسام والفروع',
            icon: 'save',
            tone: 'info',
            message:
              'هل أنت متأكد من حفظ هذه الإعدادات واعتمادها فوراً في الدفتر والموقع العام دون الحاجة لنشر منشور؟',
            confirmText: 'نعم، حفظ الإعدادات',
            cancelText: 'مراجعة',
          });
          if (!ok) return;

          isSaving = true;
          syncSaveBtnState();
          setButtonBusy(secAct, true, 'جارٍ الحفظ...');
          try {
            const res = await saveSectionsSettings(draftSections);
            hasUnsaved = false;
            showToast('تم حفظ إعدادات الأقسام والفروع وتحديثها فوراً بنجاح.', {
              type: 'success',
              duration: 3800,
            });
            finish(res.sections || draftSections);
          } catch (err) {
            showToast(err?.message || 'تعذّر حفظ إعدادات الأقسام.', {
              type: 'error',
              duration: 5200,
            });
          } finally {
            isSaving = false;
            setButtonBusy(secAct, false);
            syncSaveBtnState();
          }
          return;
        }
      }

      const editSecBtn = target.closest('[data-sec-edit]');
      if (editSecBtn instanceof HTMLButtonElement) {
        const idx = Number.parseInt(editSecBtn.getAttribute('data-sec-edit') || '-1', 10);
        const sec = draftSections[idx];
        if (!sec) return;
        const nextName = await promptModal({
          title: 'تعديل اسم القسم',
          icon: 'pencil',
          label: 'الاسم الجديد للقسم',
          defaultValue: sec.name,
          placeholder: 'اكتب الاسم الجديد...',
          required: true,
          confirmText: 'متابعة',
          cancelText: 'إلغاء',
        });
        const clean = typeof nextName === 'string' ? nextName.trim().slice(0, 48) : '';
        if (!clean || clean === sec.name) return;

        const ok = await confirmModal({
          title: 'تأكيد تعديل اسم القسم',
          icon: 'pencil',
          tone: 'warning',
          message: `هل أنت متأكد من تغيير اسم القسم من «${sec.name}» إلى «${clean}»؟`,
          confirmText: 'تأكيد التعديل',
          cancelText: 'إلغاء',
        });
        if (!ok) return;

        sec.name = clean;
        hasUnsaved = true;
        renderList();
        return;
      }

      const delSecBtn = target.closest('[data-sec-del]');
      if (delSecBtn instanceof HTMLButtonElement && canDelete) {
        const idx = Number.parseInt(delSecBtn.getAttribute('data-sec-del') || '-1', 10);
        const sec = draftSections[idx];
        if (!sec) return;
        if (draftSections.length <= 1) {
          showToast('يجب الإبقاء على قسم واحد على الأقل داخل القائمة.', { type: 'warning' });
          return;
        }
        const ok = await confirmModal({
          title: 'حذف القسم نهائياً (صلاحية المطور)',
          icon: 'trash-2',
          tone: 'danger',
          message: `هل أنت متأكد من حذف القسم «${sec.name}» مع جميع تصنيفاته الفرعية؟ لن تُحذف المنشورات القديمة ولكن سيختفي القسم من القائمة.`,
          confirmText: 'حذف القسم',
          cancelText: 'إلغاء',
        });
        if (!ok) return;

        draftSections.splice(idx, 1);
        hasUnsaved = true;
        renderList();
        return;
      }

      const addSubBtn = target.closest('[data-sub-add]');
      if (addSubBtn instanceof HTMLButtonElement) {
        const idx = Number.parseInt(addSubBtn.getAttribute('data-sub-add') || '-1', 10);
        if (idx >= 0) await handleAddSubcategory(idx);
        return;
      }

      const editSubBtn = target.closest('[data-sub-edit]');
      if (editSubBtn instanceof HTMLButtonElement) {
        const [secIdx, subIdx] = (editSubBtn.getAttribute('data-sub-edit') || '')
          .split(':')
          .map((n) => Number.parseInt(n, 10));
        const sec = draftSections[secIdx];
        if (!sec || !sec.subcategories[subIdx]) return;
        const oldSub = sec.subcategories[subIdx];

        const nextSub = await promptModal({
          title: `تعديل فرع داخل «${sec.name}»`,
          icon: 'pencil',
          label: 'الاسم الجديد للتصنيف الفرعي',
          defaultValue: oldSub,
          placeholder: 'اكتب الاسم الجديد...',
          required: true,
          confirmText: 'متابعة',
          cancelText: 'إلغاء',
        });
        const clean = typeof nextSub === 'string' ? nextSub.trim().slice(0, 48) : '';
        if (!clean || clean === oldSub) return;

        const ok = await confirmModal({
          title: 'تأكيد تعديل التصنيف الفرعي',
          icon: 'pencil',
          tone: 'warning',
          message: `هل أنت متأكد من تعديل «${oldSub}» إلى «${clean}»؟`,
          confirmText: 'تأكيد التعديل',
          cancelText: 'إلغاء',
        });
        if (!ok) return;

        sec.subcategories[subIdx] = clean;
        hasUnsaved = true;
        renderList();
        return;
      }

      const delSubBtn = target.closest('[data-sub-del]');
      if (delSubBtn instanceof HTMLButtonElement && canDelete) {
        const [secIdx, subIdx] = (delSubBtn.getAttribute('data-sub-del') || '')
          .split(':')
          .map((n) => Number.parseInt(n, 10));
        const sec = draftSections[secIdx];
        if (!sec || !sec.subcategories[subIdx]) return;
        const targetSub = sec.subcategories[subIdx];

        const ok = await confirmModal({
          title: 'حذف التصنيف الفرعي (صلاحية المطور)',
          icon: 'trash-2',
          tone: 'danger',
          message: `هل أنت متأكد من حذف الفرع «${targetSub}» من قسم «${sec.name}»؟`,
          confirmText: 'حذف الفرع',
          cancelText: 'إلغاء',
        });
        if (!ok) return;

        sec.subcategories.splice(subIdx, 1);
        hasUnsaved = true;
        renderList();
      }
    });

    backdrop.addEventListener('nb-sheet-dismiss', async () => {
      if (isSaving || isConfirmingClose) return;
      if (hasUnsaved) {
        isConfirmingClose = true;
        const discard = await confirmModal({
          title: 'تجاهل التعديلات غير المحفوظة؟',
          icon: 'alert-triangle',
          tone: 'warning',
          message: 'أجريت تعديلات على الأقسام والفروع ولم تضغط «حفظ الإعدادات» بعد. هل تريد الإغلاق وتجاهلها؟',
          confirmText: 'إغلاق بدون حفظ',
          cancelText: 'العودة للحفظ',
        });
        isConfirmingClose = false;
        if (!discard) return;
      }
      finish(null);
    });
  });
}

/**
 * نافذة تحرير نص حر مخصّصة للخطوة 3 (مع زر اختياري لسحب عنوان الخبر دون فرض أي نص).
 */
function openStudioTextEditSheet({
  title = 'تحرير النص',
  initialText = '',
  articleTitle = '',
  confirmLabel = 'تطبيق النص',
}) {
  return new Promise((resolve) => {
    const hasArticleTitle = Boolean(String(articleTitle || '').trim());
    const { backdrop, close } = mountGlassSheet({
      title,
      icon: 'type',
      bodyHtml: `
        <div class="nb-sheet-body">
          <div class="nb-field">
            <label class="nb-label" for="nb-sheet-text-area">اكتب النص الذي سيظهر على التصميم</label>
            <textarea
              id="nb-sheet-text-area"
              class="nb-textarea"
              rows="4"
              placeholder="اكتب هنا..."
              style="font-size:1.02rem;"
            >${escapeHtml(initialText)}</textarea>
          </div>
          ${
            hasArticleTitle
              ? `
                <div class="nb-chips-wrap">
                  <button type="button" class="nb-chip-btn" data-pull-article-title>
                    ${iconHtml('file-text', 'hp-icon hp-icon-sm')}
                    <span>استيراد عنوان الخبر المكتوب</span>
                  </button>
                </div>
              `
              : ''
          }
        </div>
      `,
      footHtml: `
        <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-sheet-close>إلغاء</button>
        <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-sheet-confirm>
          ${iconHtml('check', 'hp-icon hp-icon-sm')}
          <span>${escapeHtml(confirmLabel)}</span>
        </button>
      `,
    });

    const ta = backdrop.querySelector('#nb-sheet-text-area');
    const finish = (val) => close(() => resolve(val));

    if (ta instanceof HTMLTextAreaElement) {
      window.setTimeout(() => {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }, 80);
    }

    backdrop.addEventListener('click', (ev) => {
      const pullBtn =
        ev.target instanceof Element ? ev.target.closest('[data-pull-article-title]') : null;
      if (pullBtn && ta instanceof HTMLTextAreaElement) {
        ta.value = String(articleTitle || '').trim();
        ta.focus();
        return;
      }

      const okBtn = ev.target instanceof Element ? ev.target.closest('[data-sheet-confirm]') : null;
      if (okBtn && ta instanceof HTMLTextAreaElement) {
        const val = ta.value.trim();
        if (!val) {
          showToast('اكتب نصاً واحداً على الأقل أولاً.', { type: 'warning' });
          ta.focus();
          return;
        }
        finish(val);
      }
    });

    backdrop.addEventListener('nb-sheet-dismiss', () => finish(null));
  });
}

/**
 * نافذة نشر أو تحديث القالب التشاركي للفريق بأسلوب Canva.
 */
function openPublishTemplateSheet({
  defaultName = '',
  defaultCategory = 'قالب تشاركي',
  defaultTags = '',
  defaultPinned = false,
  canUpdateExisting = false,
  isAdminUser = false,
} = {}) {
  return new Promise((resolve) => {
    const categories = ['عاجل', 'بطاقة تصريح', 'تقرير خاص', 'ميداني', 'بيان', 'قالب تشاركي'];
    let pickedCat = categories.includes(defaultCategory) ? defaultCategory : 'قالب تشاركي';
    let pinForAll = Boolean(defaultPinned);

    const { backdrop, close } = mountGlassSheet({
      title: canUpdateExisting ? 'تحديث أو نشر القالب' : 'اعتماد ونشر قالب للفريق',
      icon: 'layout-template',
      bodyHtml: `
        <div class="nb-sheet-body">
          <div class="nb-governance-pill" style="background:var(--hp-rose-50);border-color:rgba(225,29,72,0.18);color:var(--hp-ink-secondary);">
            ${iconHtml('lock', 'hp-icon hp-icon-sm')}
            <span>الطبقات المقفلة ستبقى محمية عند استخدام القالب، والطبقات المفتوحة ستكون جاهزة للتعديل السريع للجميع.</span>
          </div>

          <div class="nb-field">
            <label class="nb-label" for="nb-pub-tpl-name">اسم القالب (يظهر في البحث للجميع)</label>
            <input
              id="nb-pub-tpl-name"
              type="text"
              class="nb-input"
              maxlength="60"
              value="${escapeAttr(defaultName)}"
              placeholder="مثال: قالب خبر عاجل — الحجرية"
            >
          </div>

          <div class="nb-field">
            <span class="nb-label">تصنيف القالب</span>
            <div class="nb-chips-wrap" data-pub-cats>
              ${categories
                .map(
                  (c) => `
                    <button
                      type="button"
                      class="nb-chip-btn ${c === pickedCat ? 'is-active' : ''}"
                      data-pub-cat="${escapeAttr(c)}"
                    >${escapeHtml(c)}</button>
                  `
                )
                .join('')}
            </div>
          </div>

          <div class="nb-field">
            <label class="nb-label" for="nb-pub-tpl-tags">كلمات مفتاحية للبحث السريع (اختياري)</label>
            <input
              id="nb-pub-tpl-tags"
              type="text"
              class="nb-input"
              maxlength="120"
              value="${escapeAttr(defaultTags)}"
              placeholder="مثال: عاجل، تعز، خبر، ميداني"
            >
          </div>

          ${
            isAdminUser
              ? `
                <div class="nb-switch-row ${pinForAll ? 'is-highlighted' : ''}" data-pub-pin-row>
                  <div>
                    <div class="nb-switch-title">
                      ${iconHtml('pin', 'hp-icon hp-icon-sm')}
                      <span>تثبيت القالب في صدارة القائمة للجميع</span>
                    </div>
                    <div class="nb-switch-desc">يظهر أولاً لدى كافة أعضاء غرفة الأخبار.</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="nb-switch"
                    data-pub-pin-switch
                    aria-checked="${pinForAll ? 'true' : 'false'}"
                  ></button>
                </div>
              `
              : ''
          }
        </div>
      `,
      footHtml: canUpdateExisting
        ? `
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-sheet-close>إلغاء</button>
            <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-pub-submit="new">
              ${iconHtml('copy-plus', 'hp-icon hp-icon-sm')}
              <span>نسخة جديدة</span>
            </button>
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-pub-submit="update">
              ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
              <span>تحديث القالب</span>
            </button>
          `
        : `
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-sheet-close>إلغاء</button>
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-pub-submit="new">
              ${iconHtml('cloud-upload', 'hp-icon hp-icon-sm')}
              <span>نشر القالب للجميع</span>
            </button>
          `,
    });

    const nameInput = backdrop.querySelector('#nb-pub-tpl-name');
    const tagsInput = backdrop.querySelector('#nb-pub-tpl-tags');
    const finish = (val) => close(() => resolve(val));

    if (nameInput instanceof HTMLInputElement) {
      window.setTimeout(() => nameInput.focus(), 80);
    }

    backdrop.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;

      const catBtn = target.closest('[data-pub-cat]');
      if (catBtn instanceof HTMLButtonElement) {
        pickedCat = catBtn.getAttribute('data-pub-cat') || 'قالب تشاركي';
        backdrop.querySelectorAll('[data-pub-cat]').forEach((b) => {
          b.classList.toggle('is-active', b.getAttribute('data-pub-cat') === pickedCat);
        });
        return;
      }

      const pinSw = target.closest('[data-pub-pin-switch]');
      if (pinSw instanceof HTMLButtonElement) {
        pinForAll = !pinForAll;
        pinSw.setAttribute('aria-checked', pinForAll ? 'true' : 'false');
        const row = backdrop.querySelector('[data-pub-pin-row]');
        if (row) row.classList.toggle('is-highlighted', pinForAll);
        return;
      }

      const submitBtn = target.closest('[data-pub-submit]');
      if (submitBtn instanceof HTMLButtonElement) {
        const cleanName = nameInput instanceof HTMLInputElement ? nameInput.value.trim() : '';
        if (cleanName.length < 2) {
          showToast('اكتب اسماً واضحاً للقالب أولاً.', { type: 'warning' });
          if (nameInput instanceof HTMLInputElement) nameInput.focus();
          return;
        }
        const mode = submitBtn.getAttribute('data-pub-submit') || 'new';
        finish({
          name: cleanName,
          category: pickedCat,
          tags: tagsInput instanceof HTMLInputElement ? tagsInput.value.trim() : '',
          isPinned: pinForAll,
          updateExisting: mode === 'update',
        });
      }
    });

    backdrop.addEventListener('nb-sheet-dismiss', () => finish(null));
  });
}

// === [نهاية القسم 1 من 3 — الصق القسم 2 تحت هذا السطر مباشرة] ===
// =============================================================================
// 4. نقطة الدخول الرئيسية لاستوديو النشر السريع «الدفتر المطوّر»
// =============================================================================

export async function renderNotebookView(container, params = {}) {
  if (!container) return () => {};
  ensureNotebookStylesheet();
  setFullscreenMode(true);

  const state = getState();
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  const currentUid = user.uid || staff.uid || '';

  let disposed = false;
  let currentStep = 1; // 1: الكتابة | 2: التفاصيل | 3: استوديو التصميم والنشر
  let readPreviewMode = false;
  let activePopoverName = '';
  let dockCollapsedForTyping = false;
  let continuousKeystrokes = 0;

  let autosaveTimer = null;
  let canvasRenderRaf = 0;
  let savedSelectionRange = null;

  let isUploadingCover = false;
  let isUploadingInline = false;
  let isSubmittingPost = false;
  let isExportingStudio = false;
  let isPublishingTemplate = false;
  let isDirty = false;
  let saveStateLabel = 'مسودة جديدة';
  let saveStateTone = 'idle';

  // مكتبة الشعارات السحابية المسماة (تُحفظ وتُدار بالاسم في السحابة)
  let cloudLogos = Array.isArray(state.settings?.branding?.studioLogos)
    ? [...state.settings.branding.studioLogos]
    : [];
  let logosLoaded = cloudLogos.length > 0;

  // حالة المرحلة الثالثة: محرر PixelLab + Canva الحر + الشعار المتكيّف التلقائي
  const savedWatermarkPref = loadSavedWatermarkPref(currentUid);
  let studioScene = createEmptyStudioScene({
    width: 1080,
    height: 1080,
    watermark: savedWatermarkPref,
  });
  const studioHistory = createSceneHistory(studioScene, 35);
  let selectedLayerId = '';
  let activeStudioTab = 'bg'; // templates | bg | text | image | resources | layers
  const activeStudioSubTab = {
    bg: 'gradient', // gradient | photo | overlay | size
    text: 'content', // content | font | style | bg
    image: 'glass', // glass | shape | transform
    resources: 'logo', // logo | social | editorial | external
  };
  let showNudgePad = false;
  let lastHitBoxes = [];
  let activeSnapGuides = null;
  let studioDirtySinceCoverSync = false;
  let activeTemplateId = '';
  let activeTemplateName = '';
  let filePickMode = 'overlay'; // overlay | bg | template-image | cover-direct
  const objectUrlsToRevoke = new Set();

  // القوالب السحابية التشاركية فقط (excludeBuiltins: true — إلغاء القالب الاحتياطي تماماً)
  let cloudTemplates = [];
  let templatesLoaded = false;
  let templateQuery = '';
  const templateSearchIndex = createSmartSearchIndex([], {
    fields: [
      { key: 'name', weight: 4.0 },
      { key: 'category', weight: 2.6 },
      { key: 'tags', weight: 2.5 },
      { key: 'createdByName', weight: 1.4 },
      { key: 'description', weight: 1.1 },
    ],
    pinnedKey: 'isPinned',
  });

  // قراءة الأقسام الحية دائماً من الحالة المركزية لتنعكس التعديلات الإدارية فوراً
  const getLiveSections = () => {
    const live = getState().settings?.sections;
    return Array.isArray(live) && live.length > 0 ? live : DEFAULT_SECTIONS;
  };

  const suggestedSources =
    Array.isArray(state.settings?.suggestedSources) && state.settings.suggestedSources.length > 0
      ? state.settings.suggestedSources
      : DEFAULT_SUGGESTED_SOURCES;

  const canPublishDirect = canCurrentUserPublishDirectly(state);
  const forceReview = isForceReviewActive(state);
  const allowBreaking = isAdmin(state) || hasPermission('canManageBreaking', state);
  const isAdminUser = isAdmin(state);
  const canManageSections = canCurrentUserManageSections(state);
  const canDeleteSections = canCurrentUserDeleteSections(state);
  const canManageLogos = canCurrentUserManageLogos(state);
  const displayName = staff.displayName || user.displayName || ORG_INFO.defaultAuthorName;

  const targetPostId = String(params?.postId || params?.id || '').trim();
  const form = createEmptyFormState();

  const syncStudioViewportLock = () => {
    document.body.classList.toggle('hp-notebook-studio-lock', currentStep === 3);
  };

  const registerLocalObjectUrl = (file) => {
    const url = URL.createObjectURL(file);
    objectUrlsToRevoke.add(url);
    return url;
  };

  const persistWatermarkPreference = () => {
    studioScene.watermark = createDefaultWatermark(studioScene.watermark);
    saveWatermarkPref(currentUid, studioScene.watermark);
  };

  const refreshCloudLogos = async (forceRefresh = false) => {
    try {
      const loaded = await loadCloudLogos({ forceRefresh });
      if (disposed) return;
      cloudLogos = Array.isArray(loaded) ? loaded : [];
      logosLoaded = true;

      // مزامنة الشعار النشط مع النسخة السحابية الأحدث إن وُجد معرّفه
      if (studioScene.watermark?.logoId) {
        const match = cloudLogos.find((l) => l.id === studioScene.watermark.logoId);
        if (match) {
          studioScene.watermark.logoName = match.name;
          studioScene.watermark.logoUrl = match.url;
          persistWatermarkPreference();
        }
      }

      if (currentStep === 3) {
        scheduleStudioCanvasRedraw();
        if (activeStudioTab === 'resources' && activeStudioSubTab.resources === 'logo') {
          renderStudioTrayBodyUI();
        }
      }
    } catch {
      logosLoaded = true;
    }
  };

  const refreshCloudTemplates = async () => {
    try {
      const loaded = await listStudioTemplates({ excludeBuiltins: true });
      if (disposed) return;
      cloudTemplates = Array.isArray(loaded) ? loaded : [];
      templatesLoaded = true;
      templateSearchIndex.updateItems(cloudTemplates);
      if (currentStep === 3 && activeStudioTab === 'templates') {
        renderStudioTrayBodyUI();
      }
    } catch {
      templatesLoaded = true;
    }
  };

  // تحميل الشعارات والقوالب السحابية بالتوازي دون تعطيل فتح الدفتر
  refreshCloudLogos(true);
  refreshCloudTemplates();

  // ---------------------------------------------------------------------------
  // 1) تحميل مادة قائمة للتعديل عند تمرير postId
  // ---------------------------------------------------------------------------
  if (targetPostId) {
    container.innerHTML = `
      <div class="nb-app" style="align-items:center;justify-content:center;gap:10px;color:var(--hp-crimson);font-weight:700;">
        <span class="hp-spinner" aria-hidden="true"></span>
        <span>جارٍ فتح المادة...</span>
      </div>
    `;

    try {
      const existing = await getPostById(targetPostId);
      if (disposed) return () => {};

      if (!existing) {
        showToast('المادة المطلوبة غير موجودة؛ تم فتح دفتر جديد.', { type: 'warning' });
      } else {
        form.postId = existing.id;
        form.status = existing.status || POST_STATUSES.DRAFT;
        form.title = existing.title || '';
        form.lead = existing.lead || '';
        form.body = existing.body || '';
        form.richBodyHtml = '';
        form.sectionId = existing.sectionId || '';
        form.subcategory = existing.subcategory || '';
        form.governorateId = existing.governorateId || '';
        form.sourceLabel = existing.sourceLabel || '';
        form.tags = normalizeTags(existing.tags);
        form.coverImageUrl = existing.coverImageUrl || '';
        form.coverImageKey = existing.coverImageKey || '';
        form.coverImageSha256 = existing.coverImageSha256 || '';
        form.coverImageCaption = existing.coverImageCaption || '';
        form.youtubeUrl = existing.youtubeUrl || '';
        form.authorVisibility =
          existing.authorVisibility === AUTHOR_VISIBILITY.PERSONAL
            ? AUTHOR_VISIBILITY.PERSONAL
            : AUTHOR_VISIBILITY.INSTITUTION;
        form.isBreaking = Boolean(existing.isBreaking);
        const existingSched = normalizeToDate(existing.scheduledFor);
        form.scheduledForIso = existingSched ? existingSched.toISOString() : '';
        form.reviewNote = existing.reviewNote || '';
        form.dossierId = existing.dossierId || '';
        form.liveCoverageId = existing.liveCoverageId || '';
        form.contextLabel = `تعديل مادة (${POST_STATUS_META[form.status]?.label || form.status})`;
        if (form.coverImageUrl) {
          studioScene.background.imageUrl = form.coverImageUrl;
          studioHistory.reset(studioScene);
        }
        saveStateLabel = 'محفوظة سحابياً';
        saveStateTone = 'saved';
      }
    } catch (err) {
      if (disposed) return () => {};
      showToast(`تعذّر تحميل المادة: ${err?.message || ''}`, { type: 'error' });
    }
  }

  // ---------------------------------------------------------------------------
  // 2) استقبال تسليم سياق من وحدة أخرى (تغطية حية / قضية / مونتاج)
  // ---------------------------------------------------------------------------
  const handoff = consumeModuleHandoff('notebook');
  if (handoff && typeof handoff === 'object') {
    if (handoff.title && !form.title) form.title = String(handoff.title);
    if (handoff.lead && !form.lead) form.lead = String(handoff.lead);
    if (handoff.body && !form.body) form.body = String(handoff.body);
    if (handoff.coverImageUrl) {
      form.coverImageUrl = String(handoff.coverImageUrl);
      form.coverImageKey = String(handoff.coverImageKey || '');
      form.coverImageSha256 = String(handoff.coverImageSha256 || '');
      studioScene.background.imageUrl = form.coverImageUrl;
      studioHistory.reset(studioScene);
    }
    if (handoff.sectionId) form.sectionId = String(handoff.sectionId);
    if (handoff.governorateId) form.governorateId = String(handoff.governorateId);
    if (handoff.dossierId) form.dossierId = String(handoff.dossierId);
    if (handoff.liveCoverageId) form.liveCoverageId = String(handoff.liveCoverageId);
    if (handoff.contextLabel) form.contextLabel = String(handoff.contextLabel);
    isDirty = true;
    markUnsavedChanges(true);
  }

  // ---------------------------------------------------------------------------
  // 3) استعادة المسودة المحلية المحفوظة على الهاتف بصمت
  // ---------------------------------------------------------------------------
  let localDraftKey = getLocalDraftKey(currentUid, form.postId);
  const recoveredDraft = !handoff ? readLocalDraft(localDraftKey) : null;

  if (recoveredDraft && hasAnyContent(recoveredDraft)) {
    const recoveredAt = recoveredDraft.savedAt ? formatRelativeTimeAr(recoveredDraft.savedAt) : '';
    Object.assign(form, {
      title: typeof recoveredDraft.title === 'string' ? recoveredDraft.title : form.title,
      lead: typeof recoveredDraft.lead === 'string' ? recoveredDraft.lead : form.lead,
      body: typeof recoveredDraft.body === 'string' ? recoveredDraft.body : form.body,
      richBodyHtml:
        typeof recoveredDraft.richBodyHtml === 'string'
          ? recoveredDraft.richBodyHtml
          : form.richBodyHtml,
      editorFontSize: Number(recoveredDraft.editorFontSize) || 17,
      sectionId:
        typeof recoveredDraft.sectionId === 'string' ? recoveredDraft.sectionId : form.sectionId,
      subcategory:
        typeof recoveredDraft.subcategory === 'string'
          ? recoveredDraft.subcategory
          : form.subcategory,
      governorateId:
        typeof recoveredDraft.governorateId === 'string'
          ? recoveredDraft.governorateId
          : form.governorateId,
      sourceLabel: recoveredDraft.sourceLabel || form.sourceLabel,
      tags: normalizeTags(recoveredDraft.tags || form.tags),
      coverImageUrl: recoveredDraft.coverImageUrl || form.coverImageUrl,
      coverImageKey: recoveredDraft.coverImageKey || form.coverImageKey,
      coverImageSha256: recoveredDraft.coverImageSha256 || form.coverImageSha256,
      coverImageCaption: recoveredDraft.coverImageCaption || form.coverImageCaption,
      youtubeUrl:
        typeof recoveredDraft.youtubeUrl === 'string' ? recoveredDraft.youtubeUrl : form.youtubeUrl,
      authorVisibility:
        recoveredDraft.authorVisibility === AUTHOR_VISIBILITY.PERSONAL
          ? AUTHOR_VISIBILITY.PERSONAL
          : AUTHOR_VISIBILITY.INSTITUTION,
      isBreaking: Boolean(recoveredDraft.isBreaking),
      scheduledForIso: recoveredDraft.scheduledForIso || form.scheduledForIso,
      reviewNote: recoveredDraft.reviewNote || form.reviewNote,
    });
    if (form.coverImageUrl && !studioScene.background.imageUrl) {
      studioScene.background.imageUrl = form.coverImageUrl;
      studioHistory.reset(studioScene);
    }
    isDirty = true;
    markUnsavedChanges(true);
    saveStateLabel = recoveredAt ? `مسودة محلية (${recoveredAt})` : 'مسودة محلية مستعادة';
    saveStateTone = 'dirty';
  }

  // التحقق من صلاحية القسم والفرع المختارين دون فرض أي قيمة افتراضية
  const ensureValidOptionalClassification = () => {
    const liveSections = getLiveSections();
    if (!form.sectionId) {
      form.subcategory = '';
      return;
    }
    const activeSec = liveSections.find((s) => s.id === form.sectionId);
    if (!activeSec) {
      form.sectionId = '';
      form.subcategory = '';
      return;
    }
    const subs = Array.isArray(activeSec.subcategories) ? activeSec.subcategories : [];
    if (form.subcategory && !subs.includes(form.subcategory)) {
      form.subcategory = '';
    }
  };
  ensureValidOptionalClassification();

  // ===========================================================================
  // 5. الحفظ التلقائي وتحديث المؤشرات المصغّرة
  // ===========================================================================

  const updateMicroMetaUI = () => {
    const statusTextEl = container.querySelector('[data-nb-micro-status]');
    const dotEl = container.querySelector('[data-nb-micro-dot]');
    const wordsEl = container.querySelector('[data-nb-micro-words]');

    if (statusTextEl) statusTextEl.textContent = saveStateLabel;
    if (dotEl) {
      dotEl.className = `nb-micro-dot ${
        saveStateTone === 'saved' ? 'is-saved' : saveStateTone === 'dirty' ? 'is-dirty' : ''
      }`;
    }
    if (wordsEl) {
      const stats = calculateReadingStats(form.title, form.lead, form.body);
      wordsEl.textContent = `${stats.wordCount} كلمة • ${stats.readingMinutes} د`;
    }
  };

  const scheduleLocalAutosave = () => {
    isDirty = hasAnyContent(form) || studioScene.layers.length > 0;
    markUnsavedChanges(
      isDirty,
      'مسودتك محفوظة محلياً على جهازك. هل تريد مغادرة الدفتر الآن؟'
    );

    saveStateTone = isDirty ? 'dirty' : 'idle';
    saveStateLabel = isDirty ? 'جارٍ الحفظ محلياً...' : 'دفتر جديد';
    updateMicroMetaUI();

    if (autosaveTimer) window.clearTimeout(autosaveTimer);
    if (!hasAnyContent(form)) {
      removeLocalDraft(localDraftKey);
      return;
    }

    autosaveTimer = window.setTimeout(() => {
      autosaveTimer = null;
      if (disposed) return;
      if (writeLocalDraft(localDraftKey, form)) {
        saveStateTone = 'saved';
        saveStateLabel = 'حُفظ تلقائياً على الجهاز';
        updateMicroMetaUI();
      }
    }, 1100);
  };

  const syncEditorToForm = () => {
    const editorEl = container.querySelector('#nb-paper-editor');
    if (!editorEl) return;
    form.richBodyHtml = sanitizeRichEditorHtml(editorEl.innerHTML);
    form.body = editorDomToMarkdown(editorEl);
    scheduleLocalAutosave();
  };

  // ===========================================================================
  // 6. أدوات المحرر الغني في الخطوة 1 (تشمل إدراج صور بالرابط أو الجهاز)
  // ===========================================================================

  const captureEditorSelection = () => {
    const editorEl = container.querySelector('#nb-paper-editor');
    const sel = window.getSelection();
    if (!editorEl || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (editorEl.contains(range.commonAncestorContainer)) {
      savedSelectionRange = range.cloneRange();
    }
  };

  const restoreEditorSelection = () => {
    const editorEl = container.querySelector('#nb-paper-editor');
    if (!editorEl) return;
    editorEl.focus({ preventScroll: true });
    if (savedSelectionRange) {
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(savedSelectionRange);
      }
    }
  };

  const execEditorCmd = (command, value = null) => {
    if (readPreviewMode) {
      readPreviewMode = false;
      renderCurrentStep();
    }
    restoreEditorSelection();
    try {
      document.execCommand(command, false, value);
    } catch {
      // تجاهل الأوامر غير المدعومة
    }
    captureEditorSelection();
    syncEditorToForm();
  };

  const insertHtmlAtCursor = (htmlSnippet) => {
    if (readPreviewMode) {
      readPreviewMode = false;
      renderCurrentStep();
    }
    restoreEditorSelection();
    let inserted = false;
    try {
      inserted = document.execCommand('insertHTML', false, htmlSnippet);
    } catch {
      inserted = false;
    }

    if (!inserted) {
      const editorEl = container.querySelector('#nb-paper-editor');
      if (editorEl) {
        editorEl.insertAdjacentHTML('beforeend', htmlSnippet);
      }
    }
    captureEditorSelection();
    syncEditorToForm();
  };

  const insertChecklistItem = () => {
    insertHtmlAtCursor(
      '<div class="nb-check-item"><input type="checkbox" contenteditable="false"><span class="nb-check-text">عنصر مهمة جديد</span></div><p><br></p>'
    );
  };

  const handleInsertInlineImageByUrl = async () => {
    const picked = await openImageUrlModalSheet({
      title: 'إدراج صورة بالرابط داخل المنشور',
      confirmLabel: 'إدراج في المنشور',
      showFitCanvasOption: false,
      allowDirectCoverOption: false,
      showCaptionInput: true,
    });
    if (!picked || !picked.url || disposed) return;

    const safeCap = String(picked.caption || '').trim();
    insertHtmlAtCursor(
      `<figure class="nb-inline-figure" contenteditable="false"><img src="${escapeAttr(
        picked.url
      )}" alt="${escapeAttr(safeCap || 'صورة توضيحية')}">${
        safeCap ? `<figcaption>${escapeHtml(safeCap)}</figcaption>` : ''
      }</figure><p><br></p>`
    );
    showToast('تم إدراج الصورة بالرابط داخل المنشور.', { type: 'success' });
  };

  const handleInsertLink = async () => {
    const url = await promptModal({
      title: 'إدراج رابط داخل المنشور',
      icon: 'link',
      label: 'الرابط الكامل (يبدأ بـ https://)',
      placeholder: 'https://hujariyapress.rawi-ye.com/...',
      multiline: false,
      required: true,
      confirmText: 'إدراج الرابط',
      cancelText: 'إلغاء',
    });
    if (!url || disposed) return;
    const cleanUrl = url.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      showToast('يجب أن يبدأ الرابط بـ https:// أو http://.', { type: 'warning' });
      return;
    }
    const label = await promptModal({
      title: 'النص الظاهر للرابط (اختياري)',
      icon: 'type',
      label: 'الكلمة التي سيضغط عليها القارئ',
      placeholder: 'اضغط هنا لمشاهدة المصدر',
      multiline: false,
      required: false,
      confirmText: 'تأكيد',
      cancelText: 'استخدام الرابط نفسه',
    });
    if (disposed) return;
    const linkText = typeof label === 'string' && label.trim() ? label.trim() : cleanUrl;
    insertHtmlAtCursor(
      `<a href="${escapeAttr(cleanUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
        linkText
      )}</a>&nbsp;`
    );
  };

  const togglePopover = (name) => {
    if (activePopoverName === name) {
      activePopoverName = '';
      setAdaptiveDockPopover('');
      syncAdaptiveDockForStep();
      return;
    }

    activePopoverName = name;
    dockCollapsedForTyping = false;
    syncAdaptiveDockForStep();

    if (name === 'aa') {
      const html = `
        <div class="nb-pop-panel">
          <div class="nb-pop-head">
            <span>تنسيق النص والفقرة</span>
            <button type="button" class="nb-pop-btn" data-pop-cmd="close" style="height:28px;min-width:28px;padding:0 8px;">${iconHtml('x', 'hp-icon hp-icon-sm')}</button>
          </div>
          <div class="nb-pop-row">
            <button type="button" class="nb-pop-btn" data-pop-cmd="bold" data-preserve-focus="true">${iconHtml('bold', 'hp-icon hp-icon-sm')}<span>غامق</span></button>
            <button type="button" class="nb-pop-btn" data-pop-cmd="italic" data-preserve-focus="true">${iconHtml('italic', 'hp-icon hp-icon-sm')}<span>مائل</span></button>
            <button type="button" class="nb-pop-btn" data-pop-cmd="underline" data-preserve-focus="true">${iconHtml('underline', 'hp-icon hp-icon-sm')}<span>تسطير</span></button>
            <button type="button" class="nb-pop-btn" data-pop-cmd="strikeThrough" data-preserve-focus="true">${iconHtml('strikethrough', 'hp-icon hp-icon-sm')}</button>
          </div>
          <div class="nb-pop-row">
            <button type="button" class="nb-pop-btn" data-pop-block="H2" data-preserve-focus="true">${iconHtml('heading-2', 'hp-icon hp-icon-sm')}<span>عنوان رئيسي</span></button>
            <button type="button" class="nb-pop-btn" data-pop-block="H3" data-preserve-focus="true">${iconHtml('heading-3', 'hp-icon hp-icon-sm')}<span>فرعي</span></button>
            <button type="button" class="nb-pop-btn" data-pop-block="P" data-preserve-focus="true">فقرة عادية</button>
            <button type="button" class="nb-pop-btn" data-pop-cmd="removeFormat" data-preserve-focus="true" title="مسح التنسيق">${iconHtml('eraser', 'hp-icon hp-icon-sm')}</button>
          </div>
          <div class="nb-pop-row">
            <button type="button" class="nb-pop-btn" data-pop-cmd="justifyRight" data-preserve-focus="true" title="محاذاة يمين">${iconHtml('align-right', 'hp-icon hp-icon-sm')}</button>
            <button type="button" class="nb-pop-btn" data-pop-cmd="justifyCenter" data-preserve-focus="true" title="توسيط">${iconHtml('align-center', 'hp-icon hp-icon-sm')}</button>
            <button type="button" class="nb-pop-btn" data-pop-cmd="justifyLeft" data-preserve-focus="true" title="محاذاة يسار">${iconHtml('align-left', 'hp-icon hp-icon-sm')}</button>
          </div>
        </div>
      `;

      setAdaptiveDockPopover(html, (popEl) => {
        const onPopClick = (ev) => {
          const btn = ev.target instanceof Element ? ev.target.closest('button') : null;
          if (!btn) return;
          const cmd = btn.getAttribute('data-pop-cmd');
          const blk = btn.getAttribute('data-pop-block');
          if (cmd === 'close') togglePopover('');
          else if (cmd) execEditorCmd(cmd);
          else if (blk) execEditorCmd('formatBlock', blk);
        };
        popEl.addEventListener('click', onPopClick);
        return () => popEl.removeEventListener('click', onPopClick);
      });
      return;
    }

    if (name === 'size') {
      const html = `
        <div class="nb-pop-panel">
          <div class="nb-pop-head">
            <span>حجم خط الورقة البيضاء</span>
            <button type="button" class="nb-pop-btn" data-pop-size="close" style="height:28px;min-width:28px;padding:0 8px;">${iconHtml('x', 'hp-icon hp-icon-sm')}</button>
          </div>
          <div class="nb-pop-row">
            ${EDITOR_FONT_SIZES.map(
              (sz) => `
                <button
                  type="button"
                  class="nb-pop-btn ${form.editorFontSize === sz ? 'is-active' : ''}"
                  data-pop-size="${sz}"
                  data-preserve-focus="true"
                >${sz}</button>
              `
            ).join('')}
          </div>
        </div>
      `;

      setAdaptiveDockPopover(html, (popEl) => {
        const onSizeClick = (ev) => {
          const btn = ev.target instanceof Element ? ev.target.closest('[data-pop-size]') : null;
          if (!btn) return;
          const val = btn.getAttribute('data-pop-size');
          if (val === 'close') {
            togglePopover('');
            return;
          }
          const num = Number.parseInt(val || '17', 10);
          if (num >= 14 && num <= 30) {
            form.editorFontSize = num;
            const ed = container.querySelector('#nb-paper-editor');
            if (ed instanceof HTMLElement) {
              ed.style.setProperty('--nb-editor-font-size', `${num}px`);
            }
            scheduleLocalAutosave();
            activePopoverName = '';
            setAdaptiveDockPopover('');
            syncAdaptiveDockForStep();
          }
        };
        popEl.addEventListener('click', onSizeClick);
        return () => popEl.removeEventListener('click', onSizeClick);
      });
      return;
    }

    if (name === 'color') {
      const html = `
        <div class="nb-pop-panel">
          <div class="nb-pop-head">
            <span>لون النص والتظليل</span>
            <button type="button" class="nb-pop-btn" data-pop-color-close="1" style="height:28px;min-width:28px;padding:0 8px;">${iconHtml('x', 'hp-icon hp-icon-sm')}</button>
          </div>
          <div class="nb-pop-head" style="font-size:0.72rem;">لون الكتابة</div>
          <div class="nb-pop-swatches">
            ${TEXT_COLOR_SWATCHES.map(
              (hex) => `
                <button
                  type="button"
                  class="nb-swatch"
                  style="background:${hex};"
                  data-pop-fg="${hex}"
                  data-preserve-focus="true"
                  aria-label="لون النص ${hex}"
                ></button>
              `
            ).join('')}
          </div>
          <div class="nb-pop-head" style="font-size:0.72rem;">لون التظليل</div>
          <div class="nb-pop-swatches">
            ${HIGHLIGHT_SWATCHES.map(
              (hex) => `
                <button
                  type="button"
                  class="nb-swatch ${hex === 'transparent' ? 'is-none' : ''}"
                  style="${hex === 'transparent' ? '' : `background:${hex};`}"
                  data-pop-bg="${hex}"
                  data-preserve-focus="true"
                  aria-label="${hex === 'transparent' ? 'إزالة التظليل' : `تظليل ${hex}`}"
                ></button>
              `
            ).join('')}
          </div>
        </div>
      `;

      setAdaptiveDockPopover(html, (popEl) => {
        const onColorClick = (ev) => {
          const btn = ev.target instanceof Element ? ev.target.closest('button') : null;
          if (!btn) return;
          if (btn.hasAttribute('data-pop-color-close')) {
            togglePopover('');
            return;
          }
          const fg = btn.getAttribute('data-pop-fg');
          const bg = btn.getAttribute('data-pop-bg');
          if (fg) execEditorCmd('foreColor', fg);
          if (bg) execEditorCmd('hiliteColor', bg);
        };
        popEl.addEventListener('click', onColorClick);
        return () => popEl.removeEventListener('click', onColorClick);
      });
      return;
    }

    if (name === 'insert') {
      const html = `
        <div class="nb-pop-panel">
          <div class="nb-pop-head">
            <span>إدراج داخل المنشور</span>
            <button type="button" class="nb-pop-btn" data-pop-ins="close" style="height:28px;min-width:28px;padding:0 8px;">${iconHtml('x', 'hp-icon hp-icon-sm')}</button>
          </div>
          <div class="nb-pop-row">
            <button type="button" class="nb-pop-btn" data-pop-ins="image">${iconHtml('image-plus', 'hp-icon hp-icon-sm')}<span>صورة من الجهاز</span></button>
            <button type="button" class="nb-pop-btn" data-pop-ins="image-url">${iconHtml('link-2', 'hp-icon hp-icon-sm')}<span>صورة برابط</span></button>
            <button type="button" class="nb-pop-btn" data-pop-ins="link">${iconHtml('link', 'hp-icon hp-icon-sm')}<span>رابط خارجي</span></button>
            <button type="button" class="nb-pop-btn" data-pop-ins="quote">${iconHtml('quote', 'hp-icon hp-icon-sm')}<span>اقتباس</span></button>
            <button type="button" class="nb-pop-btn" data-pop-ins="hr">${iconHtml('minus', 'hp-icon hp-icon-sm')}<span>فاصل</span></button>
          </div>
        </div>
      `;

      setAdaptiveDockPopover(html, (popEl) => {
        const onInsClick = async (ev) => {
          const btn = ev.target instanceof Element ? ev.target.closest('[data-pop-ins]') : null;
          if (!btn) return;
          const kind = btn.getAttribute('data-pop-ins');
          togglePopover('');
          if (kind === 'image') {
            const inp = container.querySelector('#nb-inline-file');
            if (inp instanceof HTMLInputElement) inp.click();
          } else if (kind === 'image-url') {
            await handleInsertInlineImageByUrl();
          } else if (kind === 'link') {
            await handleInsertLink();
          } else if (kind === 'quote') {
            execEditorCmd('formatBlock', 'BLOCKQUOTE');
          } else if (kind === 'hr') {
            insertHtmlAtCursor('<hr><p><br></p>');
          }
        };
        popEl.addEventListener('click', onInsClick);
        return () => popEl.removeEventListener('click', onInsClick);
      });
    }
  };

  // ===========================================================================
  // 7. برمجة الشريط السفلي المتكيّف والتنقل بين الخطوات الثلاث
  // ===========================================================================

  const getPrimaryPublishMeta = () => {
    if (!canPublishDirect) {
      return {
        status: POST_STATUSES.REVIEW,
        label: 'إرسال للمراجعة',
        icon: 'clipboard-check',
      };
    }
    if (form.scheduledForIso) {
      return {
        status: POST_STATUSES.SCHEDULED,
        label: 'جدولة النشر',
        icon: 'calendar-clock',
      };
    }
    return {
      status: POST_STATUSES.PUBLISHED,
      label: form.status === POST_STATUSES.PUBLISHED ? 'تحديث المنشور' : 'نشر الآن',
      icon: 'send',
    };
  };

  const syncAdaptiveDockForStep = () => {
    if (disposed) return;

    if (currentStep === 1) {
      setAdaptiveDock({
        id: DOCK_ID,
        layout: 'scroll',
        edgeToEdge: true,
        collapsed: dockCollapsedForTyping,
        revealLabel: 'أدوات التنسيق',
        revealIcon: 'sliders-horizontal',
        onReveal: () => {
          dockCollapsedForTyping = false;
          continuousKeystrokes = 0;
        },
        pinnedStart: [
          {
            id: 'collapse-dock',
            icon: 'chevron-down',
            title: 'إخفاء الشريط للتركيز',
            iconOnly: true,
            variant: 'ghost',
            preserveFocus: true,
          },
        ],
        items: [
          { id: 'undo', icon: 'undo-2', title: 'تراجع', iconOnly: true, preserveFocus: true },
          { id: 'redo', icon: 'redo-2', title: 'إعادة', iconOnly: true, preserveFocus: true },
          { type: 'separator' },
          {
            id: 'pop-aa',
            textBadge: 'Aa',
            title: 'تنسيق النص والعناوين والمحاذاة',
            active: activePopoverName === 'aa',
            preserveFocus: true,
          },
          {
            id: 'pop-size',
            textBadge: String(form.editorFontSize),
            title: 'حجم خط الكتابة',
            active: activePopoverName === 'size',
            preserveFocus: true,
          },
          {
            id: 'pop-color',
            icon: 'palette',
            title: 'لون النص والتظليل',
            iconOnly: true,
            active: activePopoverName === 'color',
            preserveFocus: true,
          },
          { id: 'checklist', icon: 'check-square', title: 'قائمة مهام', iconOnly: true, preserveFocus: true },
          { id: 'ul', icon: 'list', title: 'قائمة نقطية', iconOnly: true, preserveFocus: true },
          { id: 'ol', icon: 'list-ordered', title: 'قائمة مرقمة', iconOnly: true, preserveFocus: true },
          { id: 'quote', icon: 'quote', title: 'اقتباس صحفي', iconOnly: true, preserveFocus: true },
          {
            id: 'pop-insert',
            icon: 'image-plus',
            title: 'إدراج صورة (جهاز أو رابط) أو فاصل',
            iconOnly: true,
            active: activePopoverName === 'insert',
            preserveFocus: true,
          },
        ],
        pinnedEnd: [
          {
            id: 'next-step',
            label: 'التالي',
            icon: 'arrow-left',
            variant: 'primary',
          },
        ],
        onAction: async (actionId) => {
          if (actionId === 'collapse-dock') {
            activePopoverName = '';
            dockCollapsedForTyping = true;
            setAdaptiveDockCollapsed(true, { revealLabel: 'أدوات التنسيق' });
          } else if (actionId === 'undo') execEditorCmd('undo');
          else if (actionId === 'redo') execEditorCmd('redo');
          else if (actionId === 'pop-aa') togglePopover('aa');
          else if (actionId === 'pop-size') togglePopover('size');
          else if (actionId === 'pop-color') togglePopover('color');
          else if (actionId === 'pop-insert') togglePopover('insert');
          else if (actionId === 'checklist') insertChecklistItem();
          else if (actionId === 'ul') execEditorCmd('insertUnorderedList');
          else if (actionId === 'ol') execEditorCmd('insertOrderedList');
          else if (actionId === 'quote') execEditorCmd('formatBlock', 'BLOCKQUOTE');
          else if (actionId === 'next-step') goToStep(2);
        },
      });
      return;
    }

    if (currentStep === 2) {
      activePopoverName = '';
      setAdaptiveDock({
        id: DOCK_ID,
        layout: 'actions',
        crimsonTint: true,
        pinnedStart: [
          { id: 'prev-step', label: 'السابق', icon: 'arrow-right', variant: 'ghost' },
        ],
        items: [
          {
            id: 'save-draft',
            label: 'مسودة',
            icon: 'save',
            variant: 'soft',
            disabled: isSubmittingPost,
          },
        ],
        pinnedEnd: [
          { id: 'next-step', label: 'التصميم', icon: 'arrow-left', variant: 'primary' },
        ],
        onAction: async (actionId, btn) => {
          if (actionId === 'prev-step') goToStep(1);
          else if (actionId === 'next-step') goToStep(3);
          else if (actionId === 'save-draft') await handleSubmitPost(POST_STATUSES.DRAFT, btn);
        },
      });
      return;
    }

    // الخطوة 3: استوديو التصميم الحر (تحميل مباشر + مشاركة + مسودة + نشر نهائي)
    activePopoverName = '';
    const pubMeta = getPrimaryPublishMeta();
    const busyExport = isSubmittingPost || isUploadingCover || isExportingStudio || isPublishingTemplate;

    setAdaptiveDock({
      id: DOCK_ID,
      layout: 'actions',
      crimsonTint: true,
      pinnedStart: [
        { id: 'prev-step', icon: 'arrow-right', title: 'العودة للتفاصيل', iconOnly: true, variant: 'ghost' },
      ],
      items: [
        { id: 'download-direct', icon: 'download', title: 'تحميل مباشر للهاتف', iconOnly: true, variant: 'soft', disabled: busyExport },
        { id: 'share-direct', icon: 'share-2', title: 'مشاركة الصورة', iconOnly: true, variant: 'soft', disabled: busyExport },
        { id: 'save-draft', icon: 'save', title: 'حفظ كمسودة', iconOnly: true, variant: 'soft', disabled: isSubmittingPost },
      ],
      pinnedEnd: [
        {
          id: 'publish-final',
          label: isSubmittingPost ? 'جارٍ التنفيذ...' : pubMeta.label,
          icon: pubMeta.icon,
          variant: 'primary',
          disabled: busyExport,
        },
      ],
      onAction: async (actionId, btn) => {
        if (actionId === 'prev-step') goToStep(2);
        else if (actionId === 'download-direct') await handleDirectDownloadStudio(btn);
        else if (actionId === 'share-direct') await handleShareStudio(btn);
        else if (actionId === 'save-draft') await handleSubmitPost(POST_STATUSES.DRAFT, btn);
        else if (actionId === 'publish-final') await handleSubmitPost(pubMeta.status, btn);
      },
    });
  };

  const goToStep = (nextStep) => {
    const safeStep = Math.max(1, Math.min(3, Number(nextStep) || 1));
    if (safeStep === currentStep) return;

    if (currentStep === 1) {
      const ed = container.querySelector('#nb-paper-editor');
      if (ed) {
        form.richBodyHtml = sanitizeRichEditorHtml(ed.innerHTML);
        form.body = editorDomToMarkdown(ed);
      }
      activePopoverName = '';
      setAdaptiveDockPopover('');
    }

    currentStep = safeStep;
    dockCollapsedForTyping = false;
    window.scrollTo(0, 0);
    renderCurrentStep();
  };

  // ===========================================================================
  // 8. إدارة مشهد التصميم، الشعار المتكيّف، وإدراج الصور من الجهاز أو بالرابط
  // ===========================================================================

  const getSelectedLayer = () =>
    studioScene.layers.find((l) => l.id === selectedLayerId) || null;

  const hasStudioDesignContent = () => {
    const bg = studioScene.background || {};
    const hasBgCustom =
      Boolean(bg.imageUrl) ||
      bg.mode === 'transparent' ||
      (bg.mode === 'solid' && bg.colorStart !== '#ffffff') ||
      (bg.mode === 'gradient' && (bg.colorStart !== '#ffffff' || bg.colorEnd !== '#fff1f2'));
    const hasActiveWm = Boolean(studioScene.watermark?.enabled && studioScene.watermark?.logoUrl);
    return studioScene.layers.length > 0 || hasBgCustom || hasActiveWm;
  };

  const getSuggestedTextColorForBg = () => {
    const bg = studioScene.background || {};
    if (bg.imageUrl || bg.mode === 'transparent') return '#ffffff';
    const hex = String(bg.colorStart || '#ffffff').replace('#', '');
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      return lum < 0.54 ? '#ffffff' : '#1e161d';
    }
    return '#1e161d';
  };

  const scheduleStudioCanvasRedraw = () => {
    if (currentStep !== 3) return;
    if (canvasRenderRaf) window.cancelAnimationFrame(canvasRenderRaf);

    canvasRenderRaf = window.requestAnimationFrame(async () => {
      canvasRenderRaf = 0;
      if (disposed) return;
      const canvas = container.querySelector('#nb-studio-canvas');
      if (!(canvas instanceof HTMLCanvasElement)) return;
      const res = await renderStudioSceneToCanvas(canvas, studioScene, {
        selectedLayerId,
        snapGuides: activeSnapGuides,
        forExport: false,
      });
      lastHitBoxes = Array.isArray(res?.hitBoxes) ? res.hitBoxes : [];
    });
  };

  const renderCleanExportCanvas = async () => {
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = Number(studioScene.width) || 1080;
    exportCanvas.height = Number(studioScene.height) || 1080;
    await renderStudioSceneToCanvas(exportCanvas, studioScene, {
      selectedLayerId: '',
      snapGuides: null,
      forExport: true,
    });
    return exportCanvas;
  };

  const isCanvasExportTainted = (canvas) => {
    try {
      canvas.toDataURL('image/png');
      return false;
    } catch {
      return true;
    }
  };

  const getExternalFallbackImageUrl = () => {
    const bgUrl = String(studioScene.background?.imageUrl || '').trim();
    if (/^https?:\/\//i.test(bgUrl)) return bgUrl;
    const imgLayer = [...studioScene.layers]
      .reverse()
      .find((l) => l.type === 'image' && /^https?:\/\//i.test(String(l.src || '')));
    return imgLayer ? String(imgLayer.src).trim() : '';
  };

  const updateStudioToolbarUI = () => {
    if (currentStep !== 3) return;
    const undoBtn = container.querySelector('[data-nb-studio-act="undo"]');
    const redoBtn = container.querySelector('[data-nb-studio-act="redo"]');
    const layersBadge = container.querySelector('[data-nb-layers-count]');
    const applyBtn = container.querySelector('[data-nb-studio-act="apply-cover"]');
    const statusChip = container.querySelector('[data-nb-stage-status]');

    if (undoBtn instanceof HTMLButtonElement) undoBtn.disabled = !studioHistory.canUndo();
    if (redoBtn instanceof HTMLButtonElement) redoBtn.disabled = !studioHistory.canRedo();
    if (layersBadge) {
      layersBadge.textContent = String(studioScene.layers.length);
      layersBadge.hidden = studioScene.layers.length === 0;
    }
    if (applyBtn instanceof HTMLButtonElement) {
      const isSynced = Boolean(form.coverImageUrl && !studioDirtySinceCoverSync);
      applyBtn.classList.toggle('is-success', isSynced);
      applyBtn.classList.toggle('is-solid', !isSynced);
    }
    if (statusChip instanceof HTMLElement) {
      statusChip.hidden = !form.coverImageUrl;
      const txt = statusChip.querySelector('[data-nb-stage-status-txt]');
      if (txt) {
        txt.textContent = studioDirtySinceCoverSync
          ? 'تعديلات جديدة (ستُعتمد عند النشر)'
          : 'غلاف الخبر معتمد';
      }
    }
  };

  const renderStudioStageOverlaysUI = () => {
    if (currentStep !== 3) return;
    const hudHost = container.querySelector('[data-nb-stage-hud-host]');
    const nudgeHost = container.querySelector('[data-nb-nudge-host]');
    const layer = getSelectedLayer();

    if (hudHost) {
      if (!layer) {
        hudHost.innerHTML = '';
      } else {
        hudHost.innerHTML = `
          <div class="nb-stage-hud" role="toolbar" aria-label="أدوات الطبقة المحددة">
            ${
              layer.type === 'text' && !layer.locked
                ? `
                  <button type="button" class="nb-hud-btn" data-nb-studio-act="edit-text" title="تعديل النص">
                    ${iconHtml('pencil', 'hp-icon hp-icon-sm')}
                  </button>
                  <span class="nb-hud-sep"></span>
                `
                : ''
            }
            <button
              type="button"
              class="nb-hud-btn ${layer.locked ? 'is-active' : ''}"
              data-nb-studio-act="toggle-lock-selected"
              title="${layer.locked ? 'فتح قفل الطبقة' : 'قفل الطبقة'}"
            >
              ${iconHtml(layer.locked ? 'lock' : 'unlock', 'hp-icon hp-icon-sm')}
            </button>
            ${
              !layer.locked
                ? `
                  <button type="button" class="nb-hud-btn" data-nb-studio-act="center-selected" title="توسيط الطبقة">
                    ${iconHtml('align-center-horizontal', 'hp-icon hp-icon-sm')}
                  </button>
                  <button
                    type="button"
                    class="nb-hud-btn ${showNudgePad ? 'is-active' : ''}"
                    data-nb-studio-act="toggle-nudge"
                    title="تحريك دقيق بالأسهم"
                  >
                    ${iconHtml('move', 'hp-icon hp-icon-sm')}
                  </button>
                  <button type="button" class="nb-hud-btn" data-nb-studio-act="duplicate-selected" title="تكرار الطبقة">
                    ${iconHtml('copy', 'hp-icon hp-icon-sm')}
                  </button>
                `
                : ''
            }
            <span class="nb-hud-sep"></span>
            <button type="button" class="nb-hud-btn is-danger" data-nb-studio-act="delete-selected" title="حذف الطبقة">
              ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
            </button>
          </div>
        `;
        renderIcons(hudHost);
      }
    }

    if (nudgeHost) {
      if (showNudgePad && layer && !layer.locked) {
        nudgeHost.innerHTML = `
          <div class="nb-nudge-pad" aria-label="التحريك الدقيق">
            <span></span>
            <button type="button" class="nb-nudge-btn" data-nb-nudge="0,-1" aria-label="أعلى">${iconHtml('chevron-up', 'hp-icon hp-icon-sm')}</button>
            <span></span>
            <button type="button" class="nb-nudge-btn" data-nb-nudge="1,0" aria-label="يمين">${iconHtml('chevron-right', 'hp-icon hp-icon-sm')}</button>
            <button type="button" class="nb-nudge-btn" data-nb-studio-act="center-selected" aria-label="توسيط">${iconHtml('crosshair', 'hp-icon hp-icon-sm')}</button>
            <button type="button" class="nb-nudge-btn" data-nb-nudge="-1,0" aria-label="يسار">${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}</button>
            <span></span>
            <button type="button" class="nb-nudge-btn" data-nb-nudge="0,1" aria-label="أسفل">${iconHtml('chevron-down', 'hp-icon hp-icon-sm')}</button>
            <span></span>
          </div>
        `;
        renderIcons(nudgeHost);
      } else {
        nudgeHost.innerHTML = '';
      }
    }
  };

  const commitStudioChange = ({
    recordHistory = true,
    updateTray = false,
    updateHud = true,
    updateToolbar = true,
  } = {}) => {
    studioDirtySinceCoverSync = true;
    if (recordHistory) {
      studioHistory.push(studioScene);
    }
    scheduleStudioCanvasRedraw();
    if (updateHud) renderStudioStageOverlaysUI();
    if (updateToolbar) updateStudioToolbarUI();
    if (updateTray) renderStudioTrayUI();
    scheduleLocalAutosave();
  };

  const selectStudioLayer = (layerId, { autoSwitchTab = false } = {}) => {
    selectedLayerId = String(layerId || '');
    const layer = getSelectedLayer();
    if (!layer) {
      showNudgePad = false;
    } else if (autoSwitchTab) {
      if (layer.type === 'text') activeStudioTab = 'text';
      else if (layer.type === 'image') activeStudioTab = 'image';
      else if (layer.type === 'vector') {
        activeStudioTab = 'resources';
        if (activeStudioSubTab.resources === 'logo') {
          activeStudioSubTab.resources = 'social';
        }
      }
    }
    renderStudioStageOverlaysUI();
    renderStudioNavActiveState();
    renderStudioTrayUI();
    scheduleStudioCanvasRedraw();
  };

  const addNewTextLayerFlow = async (presetText = '') => {
    let textVal = String(presetText || '').trim();
    if (!textVal) {
      const entered = await openStudioTextEditSheet({
        title: 'إضافة نص حر جديد',
        initialText: '',
        articleTitle: form.title,
        confirmLabel: 'إضافة للوحة',
      });
      if (!entered || disposed) return;
      textVal = entered;
    }

    const offsetStep = (studioScene.layers.filter((l) => l.type === 'text').length % 5) * 6;
    const preferredFont = getPreferredStudioFont();
    const newLayer = createTextLayer({
      name: textVal.slice(0, 26),
      text: textVal,
      fontFamily: preferredFont,
      color: getSuggestedTextColorForBg(),
      x: 50,
      y: Math.min(82, 42 + offsetStep),
      fontSize: textVal.length > 46 ? 46 : 58,
    });

    await ensureStudioFontReady(newLayer.fontFamily);
    if (disposed) return;

    studioScene.layers.push(newLayer);
    selectedLayerId = newLayer.id;
    activeStudioTab = 'text';
    activeStudioSubTab.text = 'font';
    renderStudioNavActiveState();
    commitStudioChange({ recordHistory: true, updateTray: true });
  };

  const editSelectedTextLayerFlow = async () => {
    const layer = getSelectedLayer();
    if (!layer || layer.type !== 'text' || layer.locked) return;
    const updated = await openStudioTextEditSheet({
      title: 'تعديل النص',
      initialText: layer.text,
      articleTitle: form.title,
      confirmLabel: 'حفظ التعديل',
    });
    if (!updated || disposed) return;
    layer.text = updated;
    layer.name = updated.slice(0, 26);
    commitStudioChange({ recordHistory: true, updateTray: true });
  };

  const decodeLocalImageDimensions = (url) =>
    new Promise((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve({
          width: img.naturalWidth || img.width || 1080,
          height: img.naturalHeight || img.height || 1080,
        });
      img.onerror = () => resolve({ width: 1080, height: 1080 });
      img.src = url;
    });

  const applyStudioImageSource = ({
    mode = 'overlay',
    src = '',
    width = 1080,
    height = 1080,
    name = 'صورة',
    fitCanvas = false,
  }) => {
    if (!src) return;

    if (mode === 'bg') {
      if (fitCanvas) {
        const adapted = computeAdaptiveCanvasDimensions(width, height, 1600);
        studioScene.width = adapted.width;
        studioScene.height = adapted.height;
      }
      studioScene.background.imageUrl = src;
      if (studioScene.background.mode === 'transparent') {
        studioScene.background.mode = 'solid';
      }
      activeStudioTab = 'bg';
      activeStudioSubTab.bg = 'photo';
      renderStudioNavActiveState();
      commitStudioChange({ recordHistory: true, updateTray: true });
      showToast(
        fitCanvas
          ? 'تم اعتماد صورة الخلفية وتكييف مقاس اللوحة والشعار معها.'
          : 'تم اعتماد صورة الخلفية.',
        { type: 'success', duration: 2800 }
      );
      return;
    }

    if (mode === 'template-image') {
      const adapted = computeAdaptiveCanvasDimensions(width, height, 1600);
      studioScene.width = adapted.width;
      studioScene.height = adapted.height;
      const tplLayer = createImageLayer({
        name: `قالب: ${String(name || 'صورة').replace(/\.[^.]+$/, '').slice(0, 24)}`,
        src,
        x: 50,
        y: 50,
        widthPct: 100,
        aspectRatio: width / Math.max(1, height),
        fitMode: 'contain',
        borderRadius: 0,
        shadowBlur: 0,
        isTemplateImage: true,
        locked: true,
      });
      studioScene.layers.push(tplLayer);
      selectedLayerId = tplLayer.id;
      activeStudioTab = 'layers';
      renderStudioNavActiveState();
      commitStudioChange({ recordHistory: true, updateTray: true });
      showToast('تم استيراد القالب كصورة خالصة وقفل طبقته؛ يمكنك إضافة خلفية أو نصوص.', {
        type: 'success',
        duration: 3400,
      });
      return;
    }

    // الوضع الافتراضي: إضافة صورة تراكبية فوق التصميم مع كافة أدوات الشكل والإطار الزجاجي
    const overlayLayer = createImageLayer({
      name: String(name || 'صورة تراكبية').replace(/\.[^.]+$/, '').slice(0, 24),
      src,
      x: 50,
      y: 48,
      widthPct: 56,
      aspectRatio: width / Math.max(1, height),
      fitMode: 'cover',
      borderRadius: 12,
      shadowBlur: 18,
    });

    studioScene.layers.push(overlayLayer);
    selectedLayerId = overlayLayer.id;
    activeStudioTab = 'image';
    activeStudioSubTab.image = 'glass';
    renderStudioNavActiveState();
    commitStudioChange({ recordHistory: true, updateTray: true });
    showToast('تمت إضافة الصورة التراكبية؛ يمكنك تطبيق الإطار الزجاجي أو تغيير شكلها.', {
      type: 'success',
      duration: 2800,
    });
  };

  const handleStudioImagePicked = async (file) => {
    if (!file || disposed) return;

    if (filePickMode === 'cover-direct') {
      await handleDirectCoverUploadFile(file);
      return;
    }

    const localUrl = registerLocalObjectUrl(file);
    const dims = await decodeLocalImageDimensions(localUrl);
    if (disposed) return;

    applyStudioImageSource({
      mode: filePickMode,
      src: localUrl,
      width: dims.width,
      height: dims.height,
      name: file.name || 'صورة',
      fitCanvas: false,
    });
  };

  /**
   * مسار إدراج صورة عبر رابط مباشر داخل الخطوة 3 (مثالي لوكلاء المهام وللتصميم السريع).
   */
  const handleStudioImageUrlFlow = async (mode = 'bg') => {
    const titleMap = {
      bg: 'إدراج صورة خلفية عبر رابط مباشر',
      overlay: 'إضافة صورة تراكبية عبر رابط مباشر',
      'template-image': 'استيراد قالب كصورة عبر رابط مباشر',
      'cover-direct': 'اعتماد رابط صورة مباشر كغلاف للخبر',
    };
    const confirmMap = {
      bg: 'اعتماد كخلفية للتصميم',
      overlay: 'إضافة كصورة تراكبية',
      'template-image': 'استيراد القالب',
      'cover-direct': 'اعتماد كغلاف مباشر',
    };

    const picked = await openImageUrlModalSheet({
      title: titleMap[mode] || 'إدراج صورة عبر رابط مباشر',
      confirmLabel: confirmMap[mode] || 'إدراج الصورة',
      showFitCanvasOption: mode === 'bg',
      defaultFitCanvas: mode === 'bg',
      allowDirectCoverOption: mode === 'bg' || mode === 'overlay',
    });
    if (!picked || !picked.url || disposed) return;

    if (mode === 'cover-direct' || picked.directCover) {
      form.coverImageUrl = picked.url;
      form.coverImageKey = '';
      form.coverImageSha256 = '';
      form.coverImageMetaText = `رابط مباشر • ${picked.width}×${picked.height}`;
      const adapted = computeAdaptiveCanvasDimensions(picked.width, picked.height, 1600);
      studioScene.width = adapted.width;
      studioScene.height = adapted.height;
      studioScene.background.imageUrl = picked.url;
      if (studioScene.background.mode === 'transparent') {
        studioScene.background.mode = 'solid';
      }
      studioDirtySinceCoverSync = false;
      studioHistory.push(studioScene);
      scheduleStudioCanvasRedraw();
      updateStudioToolbarUI();
      renderStudioTrayUI();
      scheduleLocalAutosave();
      showToast('تم اعتماد رابط الصورة المباشر كغلاف للخبر بنجاح.', {
        type: 'success',
        duration: 3200,
      });
      return;
    }

    const urlName =
      picked.url
        .split(/[?#]/)[0]
        .split('/')
        .pop() || 'صورة برابط';

    applyStudioImageSource({
      mode,
      src: picked.url,
      width: picked.width,
      height: picked.height,
      name: urlName,
      fitCanvas: Boolean(picked.fitCanvas),
    });

    if (!picked.corsOk) {
      showToast(
        'ملاحظة: مصدر هذه الصورة يقيد التصدير عبر اللوحة (CORS)؛ عند النشر سيُعتمد رابطها المباشر تلقائياً.',
        { type: 'warning', duration: 4800 }
      );
    }
  };

  const fitCanvasToBackgroundImage = async () => {
    const bgUrl = String(studioScene.background?.imageUrl || '').trim();
    if (!bgUrl) {
      showToast('أضف صورة خلفية أولاً لتكييف مقاس اللوحة عليها.', { type: 'info' });
      return;
    }
    const dims = await decodeLocalImageDimensions(bgUrl);
    if (disposed) return;
    const adapted = computeAdaptiveCanvasDimensions(dims.width, dims.height, 1600);
    studioScene.width = adapted.width;
    studioScene.height = adapted.height;
    commitStudioChange({ recordHistory: true, updateTray: true });
    showToast(`تم تكييف مقاس اللوحة إلى ${adapted.width}×${adapted.height} مع موازنة الشعار.`, {
      type: 'success',
      duration: 2800,
    });
  };

  const applyCloudLogoToWatermark = (logo, { enable = true } = {}) => {
    if (!logo) return;
    studioScene.watermark = createDefaultWatermark({
      ...studioScene.watermark,
      enabled: enable ? true : studioScene.watermark.enabled,
      logoId: logo.id,
      logoName: logo.name,
      logoUrl: logo.url,
    });
    persistWatermarkPreference();
    commitStudioChange({ recordHistory: true, updateTray: true });
    showToast(`تم اعتماد الشعار المتكيّف «${logo.name}».`, {
      type: 'success',
      duration: 2500,
    });
  };

  const openCloudLogoPickerFlow = async () => {
    if (!logosLoaded) {
      await refreshCloudLogos(true);
      if (disposed) return;
    }

    if (cloudLogos.length === 0) {
      if (canManageLogos) {
        await openCloudLogosManagerFlow();
      } else {
        showToast('لا توجد شعارات محفوظة في السحابة بعد؛ اطلب من الإدارة إضافتها.', {
          type: 'info',
          duration: 3600,
        });
      }
      return;
    }

    const pickedId = await openGlassPickerSheet({
      title: 'اختر الشعار بالاسم (متكيّف تلقائياً)',
      icon: 'award',
      selectedValue: studioScene.watermark?.logoId || '',
      searchable: true,
      searchPlaceholder: 'ابحث باسم الشعار...',
      options: [
        {
          value: '__none__',
          label: 'بدون شعار (إيقاف)',
          sub: 'إخفاء الشعار التلقائي من اللوحة',
          badge: 'إيقاف',
        },
        ...cloudLogos.map((logo) => ({
          value: logo.id,
          label: logo.name,
          sub: 'شعار سحابي يتكيّف مع كل المقاسات',
          thumbUrl: logo.url,
        })),
      ],
    });

    if (!pickedId || disposed) return;

    if (pickedId === '__none__') {
      studioScene.watermark.enabled = false;
      persistWatermarkPreference();
      commitStudioChange({ recordHistory: true, updateTray: true });
      return;
    }

    const found = cloudLogos.find((l) => l.id === pickedId);
    if (found) {
      applyCloudLogoToWatermark(found, { enable: true });
    }
  };

  const openCloudLogosManagerFlow = async () => {
    if (!logosLoaded) {
      await refreshCloudLogos(true);
      if (disposed) return;
    }

    const res = await openLogosManagerSheet({
      initialLogos: cloudLogos,
      activeLogoId: studioScene.watermark?.logoId || '',
      canManage: canManageLogos,
    });
    if (!res || disposed) return;

    if (Array.isArray(res.logos)) {
      cloudLogos = res.logos;
      logosLoaded = true;
    }

    if (res.selectedLogo) {
      applyCloudLogoToWatermark(res.selectedLogo, { enable: true });
    } else if (
      studioScene.watermark?.logoId &&
      !cloudLogos.some((l) => l.id === studioScene.watermark.logoId)
    ) {
      studioScene.watermark.enabled = false;
      studioScene.watermark.logoId = '';
      studioScene.watermark.logoName = '';
      studioScene.watermark.logoUrl = '';
      persistWatermarkPreference();
      commitStudioChange({ recordHistory: true, updateTray: true });
    } else {
      renderStudioTrayBodyUI();
    }
  };

  const applyCloudTemplateToStudio = (tpl) => {
    if (!tpl) return;
    const prevWatermark = createDefaultWatermark(studioScene.watermark);
    studioScene = createSceneFromCloudTemplate(tpl);
    if (!studioScene.watermark?.enabled && prevWatermark.enabled && prevWatermark.logoUrl) {
      studioScene.watermark = prevWatermark;
    }
    activeTemplateId = tpl.id;
    activeTemplateName = tpl.name || '';

    // إذا كان القالب تشاركياً وفيه طبقة نصية مفتوحة، نحددها فوراً ليسهل تعديلها
    const editableText = studioScene.layers.find((l) => l.type === 'text' && !l.locked);
    selectedLayerId = editableText ? editableText.id : '';
    activeStudioTab = editableText ? 'text' : 'layers';
    renderStudioNavActiveState();
    commitStudioChange({ recordHistory: true, updateTray: true });
    showToast(`تم تطبيق القالب «${tpl.name}».`, { type: 'success', duration: 2800 });
  };

  const moveLayerInStack = (layerId, direction) => {
    const idx = studioScene.layers.findIndex((l) => l.id === layerId);
    if (idx < 0) return;
    const targetIdx = direction === 'up' ? idx + 1 : idx - 1;
    if (targetIdx < 0 || targetIdx >= studioScene.layers.length) return;
    const [moved] = studioScene.layers.splice(idx, 1);
    studioScene.layers.splice(targetIdx, 0, moved);
    commitStudioChange({ recordHistory: true, updateTray: true });
  };

  // ===========================================================================
  // 9. التصدير، التحميل المباشر، المشاركة، نشر/تحديث القالب، وحفظ المنشور
  // ===========================================================================

  const handleExportStudioToCover = async (triggerBtn = null, { silent = false } = {}) => {
    if (isExportingStudio) return false;
    isExportingStudio = true;
    if (triggerBtn instanceof HTMLButtonElement) {
      setButtonBusy(triggerBtn, true, 'رفع...');
    }
    syncAdaptiveDockForStep();

    let exportCanvas = null;
    try {
      exportCanvas = await renderCleanExportCanvas();

      // حماية ذكية ضد قيود CORS في الصور الخارجية دون الحاجة لتعديل الجسر السحابي
      if (isCanvasExportTainted(exportCanvas)) {
        const directUrl = getExternalFallbackImageUrl();
        if (directUrl) {
          form.coverImageUrl = directUrl;
          form.coverImageKey = '';
          form.coverImageSha256 = '';
          form.coverImageMetaText = 'رابط صورة مباشر';
          studioDirtySinceCoverSync = false;
          scheduleLocalAutosave();
          updateStudioToolbarUI();
          showToast(
            'الموقع الخارجي للصورة يقيد التصدير عبر اللوحة (CORS)؛ تم اعتماد رابط الصورة المباشر كغلاف للخبر.',
            { type: 'warning', duration: 4800 }
          );
          return true;
        }
        throw new Error(
          'الموقع الخارجي للصورة يمنع تصديرها أمنياً (CORS)؛ استخدم رابطاً مفتوحاً أو ارفع الصورة من جهازك.'
        );
      }

      const usePng = studioScene.background?.mode === 'transparent';
      const uploaded = await uploadCanvasImage(exportCanvas, {
        folder: 'posts/covers',
        fileName: `${activeTemplateName || form.title || 'design'}.${usePng ? 'png' : 'webp'}`,
        mimeType: usePng ? 'image/png' : 'image/webp',
        quality: 0.9,
      });

      if (disposed) return false;

      form.coverImageUrl = uploaded.url;
      form.coverImageKey = uploaded.key;
      form.coverImageSha256 = uploaded.sha256;
      form.coverImageMetaText = `تصميم الاستوديو • ${formatBytesAr(uploaded.size)}`;
      studioDirtySinceCoverSync = false;
      scheduleLocalAutosave();
      updateStudioToolbarUI();

      if (!silent) {
        showToast('تم اعتماد التصميم وربطه كغلاف للخبر بنجاح.', { type: 'success' });
      }
      return true;
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر اعتماد الصورة ورفعها.', { type: 'error', duration: 5200 });
      }
      return false;
    } finally {
      if (exportCanvas) {
        exportCanvas.width = 0;
        exportCanvas.height = 0;
      }
      isExportingStudio = false;
      if (!disposed) {
        if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, false);
        syncAdaptiveDockForStep();
      }
    }
  };

  const handleDirectDownloadStudio = async (triggerBtn = null) => {
    if (isExportingStudio) return;
    isExportingStudio = true;
    if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, true);

    let exportCanvas = null;
    try {
      exportCanvas = await renderCleanExportCanvas();
      if (isCanvasExportTainted(exportCanvas)) {
        throw new Error(
          'الموقع الخارجي للصورة يمنع تنزيلها بعد دمجها في اللوحة (قيود CORS)؛ استخدم رابطاً يسمح بالوصول أو ارفع الصورة.'
        );
      }
      await downloadCanvasImage(
        exportCanvas,
        form.title || activeTemplateName || 'hujariyapress-design',
        { mimeType: 'image/png', quality: 0.96 }
      );
      showToast('تم تحميل الصورة مباشرة إلى جهازك بجودة عالية.', { type: 'success' });
    } catch (err) {
      showToast(err?.message || 'تعذّر تحميل الصورة مباشرة.', { type: 'error', duration: 4800 });
    } finally {
      if (exportCanvas) {
        exportCanvas.width = 0;
        exportCanvas.height = 0;
      }
      isExportingStudio = false;
      if (!disposed && triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, false);
    }
  };

  const handleShareStudio = async (triggerBtn = null) => {
    if (isExportingStudio) return;
    isExportingStudio = true;
    if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, true);

    let exportCanvas = null;
    try {
      exportCanvas = await renderCleanExportCanvas();
      if (isCanvasExportTainted(exportCanvas)) {
        throw new Error(
          'الموقع الخارجي للصورة يمنع مشاركتها بعد الدمج (قيود CORS)؛ استخدم رابطاً مفتوحاً أو ارفع الصورة.'
        );
      }
      const res = await shareCanvasImage(exportCanvas, {
        title: form.title || ORG_INFO.defaultAuthorName,
        text: form.title || '',
        baseName: activeTemplateName || 'hujariyapress',
      });
      if (res.downloaded) {
        showToast('تم تحميل الصورة لمشاركتها من جهازك.', { type: 'info' });
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast(err?.message || 'تعذّرت مشاركة الصورة.', { type: 'error', duration: 4800 });
      }
    } finally {
      if (exportCanvas) {
        exportCanvas.width = 0;
        exportCanvas.height = 0;
      }
      isExportingStudio = false;
      if (!disposed && triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, false);
    }
  };

  const handlePublishTemplateFlow = async (triggerBtn = null) => {
    if (isPublishingTemplate) return;
    if (!hasStudioDesignContent()) {
      showToast('أضف خلفية أو صورة أو نصاً أولاً قبل حفظ التصميم كقالب.', { type: 'warning' });
      return;
    }

    const activeTpl = activeTemplateId
      ? cloudTemplates.find((t) => t.id === activeTemplateId)
      : null;
    const canUpdateExisting = Boolean(activeTpl && activeTpl.canDeletePermanently);

    const meta = await openPublishTemplateSheet({
      defaultName: activeTpl?.name || activeTemplateName || form.title.slice(0, 42),
      defaultCategory: activeTpl?.category || 'قالب تشاركي',
      defaultTags: Array.isArray(activeTpl?.tags) ? activeTpl.tags.join('، ') : '',
      defaultPinned: Boolean(activeTpl?.adminPinned),
      canUpdateExisting,
      isAdminUser,
    });
    if (!meta || disposed) return;

    const shouldUpdate = Boolean(meta.updateExisting && canUpdateExisting);

    isPublishingTemplate = true;
    if (triggerBtn instanceof HTMLButtonElement) {
      setButtonBusy(triggerBtn, true, shouldUpdate ? 'تحديث...' : 'نشر...');
    }
    syncAdaptiveDockForStep();

    let exportCanvas = null;
    try {
      exportCanvas = await renderCleanExportCanvas();
      if (isCanvasExportTainted(exportCanvas)) {
        throw new Error(
          'لا يمكن نشر قالب يحتوي على صورة خارجية مقيدة بـ CORS؛ استبدل الصورة بصورة مرفوعة أو رابط مفتوح.'
        );
      }
      const saved = await saveNotebookStudioTemplate({
        templateId: shouldUpdate ? activeTemplateId : '',
        name: meta.name,
        category: meta.category,
        tags: meta.tags,
        isPinned: meta.isPinned,
        scene: studioScene,
        canvas: exportCanvas,
      });

      if (disposed) return;

      activeTemplateId = saved.id;
      activeTemplateName = saved.name;
      await refreshCloudTemplates();
      showToast(
        shouldUpdate
          ? `تم تحديث القالب «${saved.name}» بنجاح.`
          : `تم نشر القالب «${saved.name}» للجميع بنجاح.`,
        {
          type: 'success',
          duration: 4000,
        }
      );
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر حفظ القالب سحابياً.', { type: 'error', duration: 5500 });
      }
    } finally {
      if (exportCanvas) {
        exportCanvas.width = 0;
        exportCanvas.height = 0;
      }
      isPublishingTemplate = false;
      if (!disposed) {
        if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, false);
        syncAdaptiveDockForStep();
      }
    }
  };

  const handleDirectCoverUploadFile = async (file) => {
    if (!file || isUploadingCover) return;
    isUploadingCover = true;
    syncAdaptiveDockForStep();
    showToast('جارٍ ضغط الصورة ورفعها مباشرة كغلاف للخبر...', { type: 'info', duration: 2400 });

    try {
      const uploaded = await uploadImageSmart(file, {
        folder: 'posts/covers',
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.84,
      });

      if (disposed) return;

      form.coverImageUrl = uploaded.url;
      form.coverImageKey = uploaded.key;
      form.coverImageSha256 = uploaded.sha256;
      const dims = uploaded.width && uploaded.height ? `${uploaded.width}×${uploaded.height}` : '';
      const sz = uploaded.size ? formatBytesAr(uploaded.size) : '';
      form.coverImageMetaText = [dims, sz, 'WebP'].filter(Boolean).join(' • ');

      studioScene.background.imageUrl = uploaded.url;
      studioDirtySinceCoverSync = false;
      studioHistory.push(studioScene);
      scheduleStudioCanvasRedraw();
      updateStudioToolbarUI();
      scheduleLocalAutosave();

      showToast('تم رفع الصورة واعتمادها مباشرة كغلاف للخبر.', { type: 'success' });
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع الصورة.', { type: 'error', duration: 5500 });
      }
    } finally {
      isUploadingCover = false;
      if (!disposed) syncAdaptiveDockForStep();
    }
  };

  const handleInlineImageUploadFile = async (file) => {
    if (!file || isUploadingInline) return;
    isUploadingInline = true;
    showToast('جارٍ ضغط ورفع الصورة الداخلية...', { type: 'info', duration: 2400 });

    try {
      const uploaded = await uploadImageSmart(file, {
        folder: 'posts/inline',
        maxWidth: 1400,
        maxHeight: 1400,
        quality: 0.84,
      });

      if (disposed) return;

      const caption = await promptModal({
        title: 'وصف الصورة الداخلية (اختياري)',
        icon: 'image',
        label: 'تعليق قصير يظهر أسفل الصورة',
        placeholder: 'مثال: جانب من التغطية الميدانية',
        multiline: false,
        required: false,
        confirmText: 'إدراج في المنشور',
        cancelText: 'إدراج بدون وصف',
      });

      if (disposed) return;
      const safeCap = typeof caption === 'string' ? caption.trim() : '';
      insertHtmlAtCursor(
        `<figure class="nb-inline-figure" contenteditable="false"><img src="${escapeAttr(
          uploaded.url
        )}" alt="${escapeAttr(safeCap || 'صورة توضيحية')}">${
          safeCap ? `<figcaption>${escapeHtml(safeCap)}</figcaption>` : ''
        }</figure><p><br></p>`
      );
      showToast('تم إدراج الصورة داخل المنشور.', { type: 'success' });
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع الصورة الداخلية.', { type: 'error', duration: 5500 });
      }
    } finally {
      isUploadingInline = false;
    }
  };

  const handleSubmitPost = async (requestedStatus, triggerBtn = null) => {
    if (isSubmittingPost) return;
    if (isUploadingCover || isUploadingInline || isExportingStudio || isPublishingTemplate) {
      showToast('انتظر لحظة حتى يكتمل تجهيز الصورة أولاً.', { type: 'warning' });
      return;
    }

    if (currentStep === 1) {
      const ed = container.querySelector('#nb-paper-editor');
      if (ed) {
        form.richBodyHtml = sanitizeRichEditorHtml(ed.innerHTML);
        form.body = editorDomToMarkdown(ed);
      }
    }

    // تصدير ورفع تصميم اللوحة تلقائياً عند النشر إذا كان هناك محتوى تصميم غير متزامن
    const needsAutoExportStudio =
      requestedStatus !== POST_STATUSES.DRAFT &&
      hasStudioDesignContent() &&
      (studioDirtySinceCoverSync || !form.coverImageUrl);

    if (needsAutoExportStudio) {
      const exported = await handleExportStudioToCover(null, { silent: true });
      if (!exported && !form.coverImageUrl) {
        showToast('تعذّر تصدير الصورة؛ يمكنك إعادة المحاولة أو الحفظ كمسودة.', {
          type: 'warning',
        });
        return;
      }
    }

    isSubmittingPost = true;
    if (triggerBtn instanceof HTMLButtonElement) {
      setButtonBusy(triggerBtn, true, 'جارٍ التنفيذ...');
    }
    syncAdaptiveDockForStep();

    try {
      const result = await savePost(
        {
          title: form.title,
          lead: form.lead,
          body: form.body,
          sectionId: form.sectionId,
          subcategory: form.subcategory,
          governorateId: form.governorateId,
          sourceLabel: form.sourceLabel,
          tags: form.tags,
          coverImageUrl: form.coverImageUrl,
          coverImageKey: form.coverImageKey,
          coverImageSha256: form.coverImageSha256,
          coverImageCaption: form.coverImageCaption,
          youtubeUrl: form.youtubeUrl,
          authorVisibility: form.authorVisibility,
          isBreaking: form.isBreaking,
          isSponsored: false,
          sponsorName: '',
          scheduledFor: form.scheduledForIso ? new Date(form.scheduledForIso) : null,
          reviewNote: form.reviewNote,
          dossierId: form.dossierId,
          liveCoverageId: form.liveCoverageId,
        },
        {
          postId: form.postId,
          requestedStatus,
        }
      );

      if (disposed) return;

      removeLocalDraft(localDraftKey);
      form.postId = result.id;
      form.status = result.status;
      localDraftKey = getLocalDraftKey(currentUid, form.postId);

      isDirty = false;
      markUnsavedChanges(false);
      saveStateTone = 'saved';

      if (result.downgradedToReview) {
        saveStateLabel = 'أُرسلت لغرفة المراجعة';
        showToast('تم حفظ المادة وإرسالها تلقائياً لغرفة المراجعة.', {
          type: 'info',
          duration: 5000,
        });
      } else if (result.status === POST_STATUSES.PUBLISHED) {
        saveStateLabel = 'منشور الآن';
        showToast(`تم النشر بنجاح باسم «${result.publicAuthorName}».`, {
          type: 'success',
          duration: 4600,
        });
      } else if (result.status === POST_STATUSES.SCHEDULED) {
        saveStateLabel = 'مجدول للنشر';
        showToast(`تمت جدولة الخبر ليُنشر في: ${formatSmartDateTimeAr(form.scheduledForIso)}`, {
          type: 'success',
          duration: 5000,
        });
      } else if (result.status === POST_STATUSES.REVIEW) {
        saveStateLabel = 'بانتظار المراجعة';
        showToast('تم إرسال المادة إلى غرفة المراجعة بنجاح.', {
          type: 'success',
          duration: 4500,
        });
      } else {
        saveStateLabel = 'مسودة محفوظة سحابياً';
        showToast('تم حفظ المسودة في قاعدة البيانات.', { type: 'success', duration: 3200 });
      }

      updateMicroMetaUI();
    } catch (err) {
      if (disposed) return;
      showToast(err?.message || 'حدث خطأ أثناء حفظ المادة.', { type: 'error', duration: 5500 });
    } finally {
      isSubmittingPost = false;
      if (!disposed) {
        if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, false);
        syncAdaptiveDockForStep();
      }
    }
  };

  // === [نهاية القسم 2 من 3 — الصق القسم 3 والأخير تحت هذا السطر مباشرة] ===
  // ===========================================================================
  // 10. دوال رسم الأجزاء التفاعلية للخطوة 2 (اختيارية بالكامل) والخطوة 3
  // ===========================================================================

  const renderStep2PickersUI = () => {
    const liveSections = getLiveSections();
    const activeSec = form.sectionId ? liveSections.find((s) => s.id === form.sectionId) : null;
    const activeSubs = Array.isArray(activeSec?.subcategories) ? activeSec.subcategories : [];
    const activeGov = form.governorateId
      ? YEMEN_GOVERNORATES.find((g) => g.id === form.governorateId)
      : null;

    const secBtn = container.querySelector('[data-nb-open-picker="section"]');
    const subBtn = container.querySelector('[data-nb-open-picker="subcategory"]');
    const govBtn = container.querySelector('[data-nb-open-picker="governorate"]');

    const secClear = container.querySelector('[data-nb-clear-picker="section"]');
    const subClear = container.querySelector('[data-nb-clear-picker="subcategory"]');
    const govClear = container.querySelector('[data-nb-clear-picker="governorate"]');

    const secValEl = container.querySelector('[data-nb-val-section]');
    const secSubEl = container.querySelector('[data-nb-sub-section]');
    const subValEl = container.querySelector('[data-nb-val-sub]');
    const subHintEl = container.querySelector('[data-nb-sub-sub]');
    const govValEl = container.querySelector('[data-nb-val-gov]');
    const govSubEl = container.querySelector('[data-nb-sub-gov]');

    if (secBtn) secBtn.classList.toggle('is-unset', !activeSec);
    if (secClear instanceof HTMLElement) secClear.hidden = !activeSec;
    if (secValEl) secValEl.textContent = activeSec ? activeSec.name : 'عام (بدون قسم محدد)';
    if (secSubEl) {
      secSubEl.textContent = activeSec
        ? activeSubs.length > 0
          ? `${activeSubs.length} تصنيفات فرعية متاحة`
          : 'اضغط للتغيير أو المسح'
        : 'اختياري — اضغط للاختيار';
    }

    if (subBtn) subBtn.classList.toggle('is-unset', !form.subcategory);
    if (subClear instanceof HTMLElement) subClear.hidden = !form.subcategory;
    if (subValEl) {
      subValEl.textContent = form.subcategory ? form.subcategory : 'عام (بدون فرع محدد)';
    }
    if (subHintEl) {
      subHintEl.textContent = form.subcategory
        ? `ضمن قسم ${activeSec?.name || ''}`
        : !activeSec
        ? 'اختياري — اختر قسماً لعرض فروعه'
        : activeSubs.length > 0
        ? `اختياري — اختر من فروع ${activeSec.name}`
        : 'لا توجد فروع لهذا القسم حالياً';
    }

    if (govBtn) govBtn.classList.toggle('is-unset', !activeGov);
    if (govClear instanceof HTMLElement) govClear.hidden = !activeGov;
    if (govValEl) govValEl.textContent = activeGov ? activeGov.name : 'عام (بدون محافظة)';
    if (govSubEl) {
      govSubEl.textContent = activeGov
        ? `المنطقة ${activeGov.region}`
        : 'اختياري — للمواد التقنية والثقافية والعامة';
    }
  };

  const renderTagsUI = () => {
    const wrap = container.querySelector('[data-nb-tags-list]');
    if (!wrap) return;
    if (form.tags.length === 0) {
      wrap.innerHTML =
        '<span style="font-size:0.74rem;color:var(--hp-ink-muted);">لا توجد وسوم مضافة بعد (اختياري).</span>';
      return;
    }
    wrap.innerHTML = form.tags
      .map(
        (tag, idx) => `
          <span class="nb-tag-pill">
            <span>#${escapeHtml(tag)}</span>
            <button type="button" class="nb-tag-remove" data-nb-remove-tag="${idx}" aria-label="حذف الوسم ${escapeAttr(tag)}">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </span>
        `
      )
      .join('');
    renderIcons(wrap);
  };

  const renderScheduleButtonUI = () => {
    const btn = container.querySelector('[data-nb-action="open-calendar"]');
    if (!btn) return;
    const hasSched = Boolean(form.scheduledForIso);
    btn.classList.toggle('is-scheduled', hasSched);
    const labelEl = btn.querySelector('[data-nb-cal-label]');
    const subEl = btn.querySelector('[data-nb-cal-sub]');
    if (labelEl) {
      labelEl.textContent = hasSched
        ? formatSmartDateTimeAr(form.scheduledForIso)
        : 'النشر الفوري (أو اضغط للجدولة الاختيارية)';
    }
    if (subEl) {
      subEl.textContent = hasSched
        ? 'اضغط لتعديل الموعد أو إزالة الجدولة'
        : 'تحديد دقيق لليوم والساعة بالتقويم العربي';
    }
  };

  const renderStudioNavActiveState = () => {
    container.querySelectorAll('[data-nb-studio-nav]').forEach((btn) => {
      btn.classList.toggle(
        'is-active',
        btn.getAttribute('data-nb-studio-nav') === activeStudioTab
      );
    });
  };

  const buildSubtabsForStudioTab = () => {
    const map = {
      bg: [
        { id: 'gradient', label: 'تدرج ولون', icon: 'palette' },
        { id: 'photo', label: 'صورة خلفية', icon: 'image' },
        { id: 'overlay', label: 'تعتيم', icon: 'sun-dim' },
        { id: 'size', label: 'المقاس', icon: 'maximize-2' },
      ],
      text: [
        { id: 'content', label: 'النص والمحاذاة', icon: 'type' },
        { id: 'font', label: 'الخط والحجم', icon: 'case-sensitive' },
        { id: 'style', label: 'اللون والتقويس', icon: 'sparkles' },
        { id: 'bg', label: 'خلفية وزجاج', icon: 'square' },
      ],
      image: [
        { id: 'glass', label: 'إطار زجاجي', icon: 'frame' },
        { id: 'shape', label: 'الشكل والحواف', icon: 'shapes' },
        { id: 'transform', label: 'الحجم والتدوير', icon: 'sliders-horizontal' },
      ],
      resources: [
        { id: 'logo', label: 'الشعار المتكيّف', icon: 'award' },
        { id: 'social', label: 'أيقونات تواصل', icon: 'share-2' },
        { id: 'editorial', label: 'عناصر عصرية', icon: 'sparkles' },
        { id: 'external', label: 'استيراد خارجي', icon: 'folder-plus' },
      ],
    };

    const items = map[activeStudioTab];
    if (!items) return '';
    const currentSub = activeStudioSubTab[activeStudioTab] || items[0].id;

    return `
      <div class="nb-tray-subtabs" role="tablist">
        ${items
          .map(
            (st) => `
              <button
                type="button"
                role="tab"
                class="nb-subtab-btn ${currentSub === st.id ? 'is-active' : ''}"
                data-nb-studio-subtab="${st.id}"
                aria-selected="${currentSub === st.id ? 'true' : 'false'}"
              >
                ${iconHtml(st.icon, 'hp-icon hp-icon-sm')}
                <span>${st.label}</span>
              </button>
            `
          )
          .join('')}
      </div>
    `;
  };

  const renderStudioTrayBodyUI = () => {
    const bodyEl = container.querySelector('[data-nb-tray-body]');
    if (!bodyEl) return;

    const layer = getSelectedLayer();
    let html = '';

    // -------------------------------------------------------------------------
    // تبويب 1: القوالب السحابية التشاركية (مع استيراد قالب من الجهاز أو بالرابط)
    // -------------------------------------------------------------------------
    if (activeStudioTab === 'templates') {
      const results = templateSearchIndex.search(templateQuery);
      const hiddenCount = getUserHiddenTemplateIds().length;

      html = `
        <div class="nb-h-strip">
          <button type="button" class="nb-chip-btn" data-nb-studio-act="new-blank-canvas">
            ${iconHtml('file-plus-2', 'hp-icon hp-icon-sm')}
            <span>مساحة فارغة</span>
          </button>
          <button type="button" class="nb-chip-btn" data-nb-studio-act="import-template-image">
            ${iconHtml('image-plus', 'hp-icon hp-icon-sm')}
            <span>قالب من الجهاز</span>
          </button>
          <button type="button" class="nb-chip-btn" data-nb-studio-act="import-template-url">
            ${iconHtml('link-2', 'hp-icon hp-icon-sm')}
            <span>قالب برابط</span>
          </button>
          <button type="button" class="nb-chip-btn is-active" data-nb-studio-act="publish-template">
            ${iconHtml('cloud-upload', 'hp-icon hp-icon-sm')}
            <span>نشر كقالب للفريق</span>
          </button>
          ${
            hiddenCount > 0
              ? `
                <button type="button" class="nb-chip-btn" data-nb-studio-act="restore-hidden-tpls">
                  ${iconHtml('rotate-ccw', 'hp-icon hp-icon-sm')}
                  <span>استعادة المخفية (${hiddenCount})</span>
                </button>
              `
              : ''
          }
        </div>

        <div class="nb-sheet-search-box">
          <span class="nb-sheet-search-ico">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
          <input
            id="nb-studio-tpl-search"
            type="search"
            class="nb-sheet-search"
            style="height:36px;font-size:0.82rem;"
            value="${escapeAttr(templateQuery)}"
            placeholder="ابحث باسم القالب أو التصنيف..."
            autocomplete="off"
          >
        </div>

        ${
          !templatesLoaded
            ? '<div style="text-align:center;padding:12px;font-size:0.78rem;color:var(--hp-ink-muted);">جارٍ تحميل القوالب السحابية...</div>'
            : results.length === 0
            ? `
              <div class="nb-tpl-empty" style="padding:14px;">
                <span>${
                  templateQuery
                    ? `لا توجد قوالب مطابقة لعبارة «${escapeHtml(templateQuery)}».`
                    : 'لا توجد قوالب محفوظة بعد. ابدأ بمساحة فارغة أو استورد صورة ثم انشرها كقالب للفريق.'
                }</span>
              </div>
            `
            : `
              <div class="nb-tpl-grid">
                ${results
                  .map((tpl) => {
                    const isCurrent = tpl.id === activeTemplateId;
                    const gradA = tpl.thumbGradient?.[0] || '#e11d48';
                    const gradB = tpl.thumbGradient?.[1] || '#4c0519';
                    const thumbSrc = tpl.thumbImageUrl || tpl.imageUrl || '';
                    const isPinned = Boolean(tpl.userPinned || tpl.adminPinned);
                    const delTitle = tpl.canDeletePermanently
                      ? 'حذف القالب نهائياً'
                      : 'إخفاء القالب من قائمتي فقط';
                    return `
                      <div class="nb-tpl-tile ${isCurrent ? 'is-active' : ''}">
                        <button
                          type="button"
                          class="nb-tpl-tile-thumb"
                          data-nb-apply-tpl="${escapeAttr(tpl.id)}"
                          style="${
                            thumbSrc
                              ? ''
                              : `background:linear-gradient(145deg,${escapeAttr(gradA)},${escapeAttr(gradB)});`
                          }"
                        >
                          ${
                            thumbSrc
                              ? `<img src="${escapeAttr(thumbSrc)}" alt="${escapeAttr(tpl.name)}" loading="lazy">`
                              : `<span style="color:#ffffff;font-weight:800;font-size:0.78rem;padding:8px;">${escapeHtml(tpl.name)}</span>`
                          }
                          <span class="nb-tpl-tile-tag">${escapeHtml(
                            tpl.templateMode === 'scene' ? 'قالب طبقات' : tpl.category || 'صورة'
                          )}</span>
                        </button>
                        <div class="nb-tpl-tile-foot">
                          <div class="nb-tpl-tile-name">${escapeHtml(tpl.name)}</div>
                          <div class="nb-tpl-tile-meta">
                            <span class="nb-tpl-tile-author">${escapeHtml(
                              tpl.createdByName || ORG_INFO.defaultAuthorName
                            )}</span>
                            <div style="display:flex;gap:3px;">
                              <button
                                type="button"
                                class="nb-layer-btn ${isPinned ? 'is-locked' : ''}"
                                style="width:26px;height:26px;"
                                data-nb-pin-tpl="${escapeAttr(tpl.id)}"
                                title="${isPinned ? 'إلغاء التثبيت' : 'تثبيت عندي'}"
                              >${iconHtml('pin', 'hp-icon hp-icon-sm')}</button>
                              <button
                                type="button"
                                class="nb-layer-btn is-danger"
                                style="width:26px;height:26px;"
                                data-nb-remove-tpl="${escapeAttr(tpl.id)}"
                                title="${escapeAttr(delTitle)}"
                              >${iconHtml(tpl.canDeletePermanently ? 'trash-2' : 'eye-off', 'hp-icon hp-icon-sm')}</button>
                            </div>
                          </div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      `;
    }

    // -------------------------------------------------------------------------
    // تبويب 2: الخلفية (تدرج / صورة من الجهاز أو رابط / تكييف المقاس / تعتيم)
    // -------------------------------------------------------------------------
    else if (activeStudioTab === 'bg') {
      const sub = activeStudioSubTab.bg || 'gradient';
      const bg = studioScene.background;

      if (sub === 'gradient') {
        html = `
          <div class="nb-h-strip">
            <button type="button" class="nb-chip-btn ${bg.mode === 'transparent' ? 'is-active' : ''}" data-nb-bg-mode="transparent">مفرغ (PNG)</button>
            <button type="button" class="nb-chip-btn ${bg.mode === 'solid' ? 'is-active' : ''}" data-nb-bg-mode="solid">لون ثابت</button>
            <button type="button" class="nb-chip-btn ${bg.mode === 'gradient' ? 'is-active' : ''}" data-nb-bg-mode="gradient">تدرج عصري</button>
            <input type="color" class="nb-color-input" data-nb-bg-color="colorStart" value="${escapeAttr(bg.colorStart || '#ffffff')}" title="اللون الأول">
            ${
              bg.mode === 'gradient'
                ? `<input type="color" class="nb-color-input" data-nb-bg-color="colorEnd" value="${escapeAttr(bg.colorEnd || '#ffe4e6')}" title="اللون الثاني">`
                : ''
            }
          </div>

          <div class="nb-h-strip">
            ${MODERN_GRADIENT_PRESETS.map(
              (g) => `
                <button
                  type="button"
                  class="nb-grad-chip"
                  data-nb-grad-preset="${escapeAttr(g.id)}"
                  title="${escapeAttr(g.label)}"
                  style="background:linear-gradient(${g.angle}deg,${g.start},${g.end});"
                ></button>
              `
            ).join('')}
          </div>

          ${
            bg.mode === 'gradient'
              ? `
                <div class="nb-slider-row">
                  <span class="nb-slider-label">زاوية التدرج</span>
                  <input type="range" class="nb-range" data-nb-bg-range="angle" min="0" max="360" value="${Number(bg.angle ?? 145)}">
                  <span class="nb-slider-val" data-nb-sval="bg-angle">${Number(bg.angle ?? 145)}°</span>
                </div>
              `
              : ''
          }
        `;
      } else if (sub === 'photo') {
        html = `
          <div class="nb-h-strip">
            <button type="button" class="nb-chip-btn is-active" data-nb-studio-act="pick-bg-url">
              ${iconHtml('link-2', 'hp-icon hp-icon-sm')}
              <span>إدراج صورة برابط</span>
            </button>
            <button type="button" class="nb-chip-btn" data-nb-studio-act="pick-bg-photo">
              ${iconHtml('image-plus', 'hp-icon hp-icon-sm')}
              <span>${bg.imageUrl ? 'تغيير من الجهاز' : 'رفع من الجهاز'}</span>
            </button>
            ${
              bg.imageUrl
                ? `
                  <button type="button" class="nb-chip-btn" data-nb-studio-act="fit-bg-size">
                    ${iconHtml('maximize-2', 'hp-icon hp-icon-sm')}
                    <span>تكييف المقاس</span>
                  </button>
                  <button type="button" class="nb-chip-btn" data-nb-studio-act="clear-bg-photo">
                    ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                    <span>إزالة</span>
                  </button>
                `
                : ''
            }
          </div>
          ${
            bg.imageUrl
              ? `
                <div class="nb-slider-row">
                  <span class="nb-slider-label">التكبير</span>
                  <input type="range" class="nb-range" data-nb-bg-range="imageScale" min="60" max="240" value="${Number(bg.imageScale ?? 100)}">
                  <span class="nb-slider-val" data-nb-sval="bg-imageScale">${Number(bg.imageScale ?? 100)}%</span>
                </div>
                <div class="nb-slider-row">
                  <span class="nb-slider-label">إزاحة أفقية</span>
                  <input type="range" class="nb-range" data-nb-bg-range="imageOffsetX" min="-70" max="70" value="${Number(bg.imageOffsetX ?? 0)}">
                  <span class="nb-slider-val" data-nb-sval="bg-imageOffsetX">${Number(bg.imageOffsetX ?? 0)}</span>
                </div>
                <div class="nb-slider-row">
                  <span class="nb-slider-label">إزاحة عمودية</span>
                  <input type="range" class="nb-range" data-nb-bg-range="imageOffsetY" min="-70" max="70" value="${Number(bg.imageOffsetY ?? 0)}">
                  <span class="nb-slider-val" data-nb-sval="bg-imageOffsetY">${Number(bg.imageOffsetY ?? 0)}</span>
                </div>
                <div class="nb-slider-row">
                  <span class="nb-slider-label">تمويه الخلفية</span>
                  <input type="range" class="nb-range" data-nb-bg-range="imageBlur" min="0" max="20" value="${Number(bg.imageBlur ?? 0)}">
                  <span class="nb-slider-val" data-nb-sval="bg-imageBlur">${Number(bg.imageBlur ?? 0)}px</span>
                </div>
              `
              : '<div style="font-size:0.76rem;color:var(--hp-ink-muted);">يمكنك لصق رابط صورة مباشرة أو رفعها من جهازك، وسيتكيّف الشعار معها تلقائياً.</div>'
          }
        `;
      } else if (sub === 'overlay') {
        html = `
          <div class="nb-h-strip">
            ${[
              { id: 'none', label: 'بدون تعتيم' },
              { id: 'bottom', label: 'تدرج سفلي' },
              { id: 'top-bottom', label: 'علوي وسفلي' },
              { id: 'full', label: 'تعتيم كامل' },
            ]
              .map(
                (ov) => `
                  <button type="button" class="nb-chip-btn ${bg.overlayStyle === ov.id ? 'is-active' : ''}" data-nb-bg-ovstyle="${ov.id}">${ov.label}</button>
                `
              )
              .join('')}
            <input type="color" class="nb-color-input" data-nb-bg-color="overlayColor" value="${escapeAttr(bg.overlayColor || '#120810')}" title="لون التعتيم">
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">قوة التعتيم</span>
            <input type="range" class="nb-range" data-nb-bg-range="overlayOpacity" min="0" max="95" value="${Number(bg.overlayOpacity ?? 0)}">
            <span class="nb-slider-val" data-nb-sval="bg-overlayOpacity">${Number(bg.overlayOpacity ?? 0)}%</span>
          </div>
        `;
      } else {
        html = `
          <div class="nb-h-strip">
            ${
              bg.imageUrl
                ? `
                  <button type="button" class="nb-tool-tile" data-nb-studio-act="fit-bg-size">
                    ${iconHtml('scan', 'hp-icon hp-icon-sm')}
                    <span>مقاس الصورة</span>
                  </button>
                `
                : ''
            }
            ${STUDIO_SIZE_PRESETS.map(
              (sz) => `
                <button
                  type="button"
                  class="nb-tool-tile ${studioScene.width === sz.width && studioScene.height === sz.height ? 'is-active' : ''}"
                  data-nb-canvas-size="${sz.width}x${sz.height}"
                >
                  ${iconHtml('maximize-2', 'hp-icon hp-icon-sm')}
                  <span>${escapeHtml(sz.label)}</span>
                </button>
              `
            ).join('')}
          </div>
        `;
      }
    }

    // -------------------------------------------------------------------------
    // تبويب 3: النصوص الحرة المتعددة + ذاكرة الخط الذكية + التقويس والزجاج
    // -------------------------------------------------------------------------
    else if (activeStudioTab === 'text') {
      const sub = activeStudioSubTab.text || 'content';
      const isTextSel = layer && layer.type === 'text';

      const quickAddRow = `
        <div class="nb-h-strip">
          <button type="button" class="nb-chip-btn is-active" data-nb-studio-act="add-text">
            ${iconHtml('plus', 'hp-icon hp-icon-sm')}
            <span>إضافة نص حر</span>
          </button>
          ${
            form.title.trim()
              ? `
                <button type="button" class="nb-chip-btn" data-nb-studio-act="add-title-text">
                  ${iconHtml('file-text', 'hp-icon hp-icon-sm')}
                  <span>سحب عنوان الخبر</span>
                </button>
              `
              : ''
          }
          ${
            isTextSel && !layer.locked
              ? `
                <button type="button" class="nb-chip-btn" data-nb-studio-act="edit-text">
                  ${iconHtml('pencil', 'hp-icon hp-icon-sm')}
                  <span>تعديل النص</span>
                </button>
              `
              : ''
          }
        </div>
      `;

      if (!isTextSel) {
        html = `
          ${quickAddRow}
          <div style="font-size:0.76rem;color:var(--hp-ink-muted);">
            لا يوجد نص افتراضي مفروض؛ اضغط «إضافة نص حر» لإنشاء العدد الذي تريده من النصوص وتحريكها بحرية.
          </div>
        `;
      } else if (layer.locked) {
        html = `
          ${quickAddRow}
          <div style="font-size:0.78rem;color:#b45309;font-weight:700;">
            طبقة النص المحددة مقفلة حالياً؛ افتح قفلها من الشريط العلوي للوحة لتعديلها.
          </div>
        `;
      } else if (sub === 'content') {
        html = `
          ${quickAddRow}
          <div class="nb-h-strip">
            ${[
              { id: 'right', icon: 'align-right', label: 'يمين' },
              { id: 'center', icon: 'align-center', label: 'وسط' },
              { id: 'left', icon: 'align-left', label: 'يسار' },
            ]
              .map(
                (a) => `
                  <button type="button" class="nb-pop-btn ${layer.align === a.id ? 'is-active' : ''}" data-nb-layer-prop="align:${a.id}">
                    ${iconHtml(a.icon, 'hp-icon hp-icon-sm')}
                    <span>${a.label}</span>
                  </button>
                `
              )
              .join('')}
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">عرض السطر</span>
            <input type="range" class="nb-range" data-nb-layer-range="maxWidthPct" min="24" max="96" value="${Number(layer.maxWidthPct ?? 84)}">
            <span class="nb-slider-val" data-nb-sval="maxWidthPct">${Number(layer.maxWidthPct ?? 84)}%</span>
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">تباعد الأسطر</span>
            <input type="range" class="nb-range" data-nb-layer-range="lineHeight" min="100" max="210" value="${Math.round((Number(layer.lineHeight) || 1.38) * 100)}">
            <span class="nb-slider-val" data-nb-sval="lineHeight">${(Number(layer.lineHeight) || 1.38).toFixed(2)}</span>
          </div>
        `;
      } else if (sub === 'font') {
        const fonts = getAvailableTemplateFonts();
        const curFont = fonts.find((f) => f.id === layer.fontFamily) || fonts[0];
        html = `
          <div class="nb-h-strip">
            <button type="button" class="nb-picker-trigger" style="min-height:38px;padding:5px 10px;flex:1;" data-nb-studio-act="pick-font">
              <span class="nb-picker-main">
                <span class="nb-picker-val" style="font-size:0.82rem;font-family:${escapeAttr(curFont?.family || 'inherit')};">${escapeHtml(curFont?.label || layer.fontFamily)}</span>
              </span>
              ${iconHtml('chevron-down', 'hp-icon hp-icon-sm')}
            </button>
            <button type="button" class="nb-pop-btn ${layer.fontWeight === '800' ? 'is-active' : ''}" data-nb-layer-toggle="bold" title="غامق">${iconHtml('bold', 'hp-icon hp-icon-sm')}</button>
            <button type="button" class="nb-pop-btn ${layer.italic ? 'is-active' : ''}" data-nb-layer-toggle="italic" title="مائل">${iconHtml('italic', 'hp-icon hp-icon-sm')}</button>
            <button type="button" class="nb-pop-btn ${layer.underline ? 'is-active' : ''}" data-nb-layer-toggle="underline" title="تسطير">${iconHtml('underline', 'hp-icon hp-icon-sm')}</button>
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">حجم الخط</span>
            <input type="range" class="nb-range" data-nb-layer-range="fontSize" min="16" max="200" value="${Number(layer.fontSize ?? 56)}">
            <span class="nb-slider-val" data-nb-sval="fontSize">${Number(layer.fontSize ?? 56)}px</span>
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">الشفافية</span>
            <input type="range" class="nb-range" data-nb-layer-range="opacity" min="10" max="100" value="${Number(layer.opacity ?? 100)}">
            <span class="nb-slider-val" data-nb-sval="opacity">${Number(layer.opacity ?? 100)}%</span>
          </div>
        `;
      } else if (sub === 'style') {
        html = `
          <div class="nb-h-strip">
            ${STUDIO_SWATCHES.map(
              (hex) => `
                <button type="button" class="nb-swatch ${layer.color === hex ? 'is-active' : ''}" style="background:${hex};" data-nb-layer-prop="color:${hex}"></button>
              `
            ).join('')}
            <input type="color" class="nb-color-input" data-nb-layer-color="color" value="${escapeAttr(layer.color || '#ffffff')}" title="لون مخصّص">
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">التقويس</span>
            <input type="range" class="nb-range" data-nb-layer-range="curve" min="-90" max="90" value="${Number(layer.curve ?? 0)}">
            <span class="nb-slider-val" data-nb-sval="curve">${Number(layer.curve ?? 0)}</span>
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">التدوير</span>
            <input type="range" class="nb-range" data-nb-layer-range="rotation" min="-180" max="180" value="${Number(layer.rotation ?? 0)}">
            <span class="nb-slider-val" data-nb-sval="rotation">${Number(layer.rotation ?? 0)}°</span>
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">الحد والظل</span>
            <input type="range" class="nb-range" data-nb-layer-range="strokeWidth" min="0" max="12" value="${Number(layer.strokeWidth ?? 0)}" title="سمك الحد">
            <span class="nb-slider-val" data-nb-sval="strokeWidth">${Number(layer.strokeWidth ?? 0)}px</span>
          </div>
        `;
      } else {
        html = `
          <div class="nb-h-strip">
            <button type="button" class="nb-chip-btn ${layer.bgMode === 'none' ? 'is-active' : ''}" data-nb-layer-prop="bgMode:none">بدون خلفية</button>
            <button type="button" class="nb-chip-btn ${layer.bgMode === 'glass' ? 'is-active' : ''}" data-nb-layer-prop="bgMode:glass">خلفية زجاجية</button>
            <button type="button" class="nb-chip-btn ${layer.bgMode === 'solid' ? 'is-active' : ''}" data-nb-layer-prop="bgMode:solid">لون صلب</button>
            ${
              layer.bgMode === 'solid'
                ? `<input type="color" class="nb-color-input" data-nb-layer-color="bgColor" value="${escapeAttr(layer.bgColor || '#e11d48')}" title="لون الخلفية">`
                : ''
            }
          </div>
          ${
            layer.bgMode === 'glass'
              ? `
                <div class="nb-h-strip">
                  ${GLASS_FRAME_TINTS.map(
                    (gt) => `
                      <button type="button" class="nb-chip-btn ${layer.glassTint === gt.id ? 'is-active' : ''}" data-nb-layer-prop="glassTint:${gt.id}">${escapeHtml(gt.label)}</button>
                    `
                  ).join('')}
                </div>
              `
              : ''
          }
          ${
            layer.bgMode !== 'none'
              ? `
                <div class="nb-slider-row">
                  <span class="nb-slider-label">انحناء الخلفية</span>
                  <input type="range" class="nb-range" data-nb-layer-range="bgRadius" min="0" max="48" value="${Number(layer.bgRadius ?? 18)}">
                  <span class="nb-slider-val" data-nb-sval="bgRadius">${Number(layer.bgRadius ?? 18)}px</span>
                </div>
              `
              : ''
          }
        `;
      }
    }

    // -------------------------------------------------------------------------
    // تبويب 4: الصور (إدراج برابط + رفع من الجهاز + غلاف مباشر + الإطار الزجاجي)
    // -------------------------------------------------------------------------
    else if (activeStudioTab === 'image') {
      const sub = activeStudioSubTab.image || 'glass';
      const isImgSel = layer && layer.type === 'image';

      const imgQuickRow = `
        <div class="nb-h-strip">
          <button type="button" class="nb-chip-btn is-active" data-nb-studio-act="add-overlay-url">
            ${iconHtml('link-2', 'hp-icon hp-icon-sm')}
            <span>صورة برابط</span>
          </button>
          <button type="button" class="nb-chip-btn" data-nb-studio-act="add-overlay-image">
            ${iconHtml('image-plus', 'hp-icon hp-icon-sm')}
            <span>من الجهاز</span>
          </button>
          <button type="button" class="nb-chip-btn" data-nb-studio-act="cover-direct-url">
            ${iconHtml('globe', 'hp-icon hp-icon-sm')}
            <span>غلاف برابط</span>
          </button>
          <button type="button" class="nb-chip-btn" data-nb-studio-act="upload-cover-direct">
            ${iconHtml('upload', 'hp-icon hp-icon-sm')}
            <span>غلاف من الجهاز</span>
          </button>
        </div>
      `;

      if (!isImgSel) {
        html = `
          ${imgQuickRow}
          <div style="font-size:0.76rem;color:var(--hp-ink-muted);">
            أضف صورة برابط مباشر أو من جهازك للتحكم بإطارها الزجاجي الشفاف وشكلها الهندسي وحوافها.
          </div>
        `;
      } else if (layer.locked) {
        html = `
          ${imgQuickRow}
          <div style="font-size:0.78rem;color:#b45309;font-weight:700;">
            هذه الصورة مقفلة حالياً؛ افتح قفلها من الشريط العلوي للوحة لتعديل خصائصها.
          </div>
        `;
      } else if (sub === 'glass') {
        const gf = layer.glassFrame || {};
        html = `
          <div class="nb-h-strip">
            <button type="button" class="nb-chip-btn ${gf.enabled ? 'is-active' : ''}" data-nb-studio-act="toggle-glass-frame">
              ${iconHtml('frame', 'hp-icon hp-icon-sm')}
              <span>${gf.enabled ? 'الإطار الزجاجي: مفعّل' : 'تفعيل الإطار الزجاجي'}</span>
            </button>
            ${
              gf.enabled
                ? GLASS_FRAME_TINTS.map(
                    (gt) => `
                      <button type="button" class="nb-chip-btn ${gf.tint === gt.id ? 'is-active' : ''}" data-nb-glass-prop="tint:${gt.id}">${escapeHtml(gt.label)}</button>
                    `
                  ).join('')
                : ''
            }
          </div>
          ${
            gf.enabled
              ? `
                <div class="nb-slider-row">
                  <span class="nb-slider-label">سمك الإطار</span>
                  <input type="range" class="nb-range" data-nb-glass-range="padding" min="4" max="42" value="${Number(gf.padding ?? 16)}">
                  <span class="nb-slider-val" data-nb-sval="gf-padding">${Number(gf.padding ?? 16)}px</span>
                </div>
                <div class="nb-slider-row">
                  <span class="nb-slider-label">شفافية الزجاج</span>
                  <input type="range" class="nb-range" data-nb-glass-range="opacity" min="15" max="100" value="${Number(gf.opacity ?? 82)}">
                  <span class="nb-slider-val" data-nb-sval="gf-opacity">${Number(gf.opacity ?? 82)}%</span>
                </div>
                <div class="nb-slider-row">
                  <span class="nb-slider-label">ضبابية الزجاج</span>
                  <input type="range" class="nb-range" data-nb-glass-range="blur" min="0" max="26" value="${Number(gf.blur ?? 14)}">
                  <span class="nb-slider-val" data-nb-sval="gf-blur">${Number(gf.blur ?? 14)}px</span>
                </div>
              `
              : `${imgQuickRow}`
          }
        `;
      } else if (sub === 'shape') {
        html = `
          <div class="nb-h-strip">
            ${OVERLAY_MASK_SHAPES.map(
              (m) => `
                <button type="button" class="nb-chip-btn ${layer.maskShape === m.id ? 'is-active' : ''}" data-nb-layer-prop="maskShape:${m.id}">
                  ${iconHtml(m.icon, 'hp-icon hp-icon-sm')}
                  <span>${escapeHtml(m.label)}</span>
                </button>
              `
            ).join('')}
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">انحناء الحواف</span>
            <input type="range" class="nb-range" data-nb-layer-range="borderRadius" min="0" max="50" value="${Number(layer.borderRadius ?? 8)}">
            <span class="nb-slider-val" data-nb-sval="borderRadius">${Number(layer.borderRadius ?? 8)}%</span>
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">حد خارجي</span>
            <input type="range" class="nb-range" data-nb-layer-range="borderWidth" min="0" max="22" value="${Number(layer.borderWidth ?? 0)}">
            <span class="nb-slider-val" data-nb-sval="borderWidth">${Number(layer.borderWidth ?? 0)}px</span>
            <input type="color" class="nb-color-input" style="width:26px;height:26px;" data-nb-layer-color="borderColor" value="${escapeAttr(layer.borderColor || '#ffffff')}" title="لون الحد">
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">الظل</span>
            <input type="range" class="nb-range" data-nb-layer-range="shadowBlur" min="0" max="54" value="${Number(layer.shadowBlur ?? 18)}">
            <span class="nb-slider-val" data-nb-sval="shadowBlur">${Number(layer.shadowBlur ?? 18)}px</span>
          </div>
        `;
      } else {
        html = `
          <div class="nb-h-strip">
            <button type="button" class="nb-chip-btn ${layer.fitMode === 'cover' ? 'is-active' : ''}" data-nb-layer-prop="fitMode:cover">ملء الإطار</button>
            <button type="button" class="nb-chip-btn ${layer.fitMode === 'contain' ? 'is-active' : ''}" data-nb-layer-prop="fitMode:contain">احتواء كامل</button>
            <button type="button" class="nb-chip-btn ${layer.flipX ? 'is-active' : ''}" data-nb-layer-toggle="flipX">قلب أفقي</button>
            <button type="button" class="nb-chip-btn ${layer.flipY ? 'is-active' : ''}" data-nb-layer-toggle="flipY">قلب عمودي</button>
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">الحجم</span>
            <input type="range" class="nb-range" data-nb-layer-range="widthPct" min="10" max="135" value="${Number(layer.widthPct ?? 56)}">
            <span class="nb-slider-val" data-nb-sval="widthPct">${Number(layer.widthPct ?? 56)}%</span>
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">التدوير</span>
            <input type="range" class="nb-range" data-nb-layer-range="rotation" min="-180" max="180" value="${Number(layer.rotation ?? 0)}">
            <span class="nb-slider-val" data-nb-sval="rotation">${Number(layer.rotation ?? 0)}°</span>
          </div>
          <div class="nb-slider-row">
            <span class="nb-slider-label">الشفافية</span>
            <input type="range" class="nb-range" data-nb-layer-range="opacity" min="10" max="100" value="${Number(layer.opacity ?? 100)}">
            <span class="nb-slider-val" data-nb-sval="opacity">${Number(layer.opacity ?? 100)}%</span>
          </div>
        `;
      }
    }

    // -------------------------------------------------------------------------
    // تبويب 5: الشعارات المتكيّفة بالاسم + الموارد المتجهة العصرية
    // -------------------------------------------------------------------------
    else if (activeStudioTab === 'resources') {
      const sub = activeStudioSubTab.resources || 'logo';
      const isVecSel = layer && layer.type === 'vector' && !layer.locked;

      if (sub === 'logo') {
        const wm = createDefaultWatermark(studioScene.watermark);
        const isActiveWm = Boolean(wm.enabled && wm.logoUrl);

        html = `
          <div class="nb-h-strip">
            <button
              type="button"
              class="nb-chip-btn ${isActiveWm ? 'is-active' : ''}"
              data-nb-studio-act="toggle-watermark"
            >
              ${iconHtml(isActiveWm ? 'check-circle-2' : 'circle', 'hp-icon hp-icon-sm')}
              <span>${isActiveWm ? 'اعتماد الشعار: مفعّل' : 'اعتماد الشعار التلقائي'}</span>
            </button>
            <button type="button" class="nb-chip-btn" data-nb-studio-act="pick-cloud-logo">
              ${iconHtml('search', 'hp-icon hp-icon-sm')}
              <span>${wm.logoName ? `الشعار: ${escapeHtml(wm.logoName)}` : 'اختيار شعار بالاسم'}</span>
            </button>
            <button type="button" class="nb-chip-btn" data-nb-studio-act="manage-cloud-logos">
              ${iconHtml(canManageLogos ? 'plus-circle' : 'award', 'hp-icon hp-icon-sm')}
              <span>${canManageLogos ? 'إضافة وإدارة الشعارات' : 'مكتبة الشعارات'}</span>
            </button>
          </div>

          ${
            cloudLogos.length > 0
              ? `
                <div class="nb-h-strip">
                  ${cloudLogos
                    .map(
                      (lg) => `
                        <button
                          type="button"
                          class="nb-chip-btn ${isActiveWm && wm.logoId === lg.id ? 'is-active' : ''}"
                          data-nb-wm-logo-chip="${escapeAttr(lg.id)}"
                        >
                          <img src="${escapeAttr(lg.url)}" alt="" style="width:16px;height:16px;object-fit:contain;border-radius:4px;">
                          <span>${escapeHtml(lg.name)}</span>
                        </button>
                      `
                    )
                    .join('')}
                </div>
              `
              : `<div style="font-size:0.74rem;color:var(--hp-ink-muted);">${
                  logosLoaded
                    ? canManageLogos
                      ? 'اضغط «إضافة وإدارة الشعارات» لحفظ شعاراتك وتسميتها سحابياً لتظهر هنا بالاسم.'
                      : 'لا توجد شعارات سحابية محفوظة بعد.'
                    : 'جارٍ تحميل مكتبة الشعارات السحابية...'
                }</div>`
          }

          ${
            isActiveWm
              ? `
                <div class="nb-h-strip">
                  ${WATERMARK_POSITIONS.map(
                    (p) => `
                      <button
                        type="button"
                        class="nb-chip-btn ${wm.position === p.id ? 'is-active' : ''}"
                        data-nb-wm-pos="${escapeAttr(p.id)}"
                      >${escapeHtml(p.label)}</button>
                    `
                  ).join('')}
                </div>

                <div class="nb-h-strip">
                  ${WATERMARK_BACKDROPS.map(
                    (b) => `
                      <button
                        type="button"
                        class="nb-chip-btn ${wm.backdrop === b.id ? 'is-active' : ''}"
                        data-nb-wm-backdrop="${escapeAttr(b.id)}"
                      >${escapeHtml(b.label)}</button>
                    `
                  ).join('')}
                </div>

                <div class="nb-slider-row">
                  <span class="nb-slider-label">حجم الشعار</span>
                  <input type="range" class="nb-range" data-nb-wm-range="sizePct" min="6" max="36" value="${Number(wm.sizePct ?? 15)}">
                  <span class="nb-slider-val" data-nb-sval="wm-sizePct">${Number(wm.sizePct ?? 15)}%</span>
                </div>
                <div class="nb-slider-row">
                  <span class="nb-slider-label">الهامش</span>
                  <input type="range" class="nb-range" data-nb-wm-range="marginPct" min="1.5" max="14" step="0.5" value="${Number(wm.marginPct ?? 4.2)}">
                  <span class="nb-slider-val" data-nb-sval="wm-marginPct">${Number(wm.marginPct ?? 4.2)}%</span>
                </div>
                <div class="nb-slider-row">
                  <span class="nb-slider-label">الشفافية</span>
                  <input type="range" class="nb-range" data-nb-wm-range="opacity" min="15" max="100" value="${Number(wm.opacity ?? 94)}">
                  <span class="nb-slider-val" data-nb-sval="wm-opacity">${Number(wm.opacity ?? 94)}%</span>
                </div>
              `
              : ''
          }
        `;
      } else if (sub === 'social' || sub === 'editorial') {
        const pack = MODERN_VECTOR_PACK.filter((v) => v.group === sub);
        html = `
          <div class="nb-h-strip">
            ${pack
              .map(
                (v) => `
                  <button
                    type="button"
                    class="nb-resource-btn"
                    data-nb-add-vector="${escapeAttr(v.id)}"
                    title="${escapeAttr(v.label)}"
                  >
                    ${buildVectorPreviewSvg(v, v.defaultBg && v.defaultBg !== 'none' ? v.defaultBg : v.defaultColor)}
                    <span>${escapeHtml(v.label)}</span>
                  </button>
                `
              )
              .join('')}
          </div>
          ${
            isVecSel
              ? `
                <div class="nb-slider-row">
                  <span class="nb-slider-label">حجم العنصر</span>
                  <input type="range" class="nb-range" data-nb-layer-range="sizePct" min="4" max="80" value="${Number(layer.sizePct ?? 12)}">
                  <span class="nb-slider-val" data-nb-sval="sizePct">${Number(layer.sizePct ?? 12)}%</span>
                </div>
                <div class="nb-h-strip">
                  <button type="button" class="nb-chip-btn ${layer.badgeStyle === 'none' ? 'is-active' : ''}" data-nb-layer-prop="badgeStyle:none">بدون خلفية</button>
                  <button type="button" class="nb-chip-btn ${layer.badgeStyle === 'glass-circle' ? 'is-active' : ''}" data-nb-layer-prop="badgeStyle:glass-circle">زجاجي دائري</button>
                  <button type="button" class="nb-chip-btn ${layer.badgeStyle === 'glass-rounded' ? 'is-active' : ''}" data-nb-layer-prop="badgeStyle:glass-rounded">زجاجي مربع</button>
                  <button type="button" class="nb-chip-btn ${layer.badgeStyle === 'solid-circle' ? 'is-active' : ''}" data-nb-layer-prop="badgeStyle:solid-circle">ملوّن دائري</button>
                  <input type="color" class="nb-color-input" data-nb-layer-color="color" value="${escapeAttr(layer.color || '#ffffff')}" title="لون الأيقونة">
                  <input type="color" class="nb-color-input" data-nb-layer-color="badgeColor" value="${escapeAttr(layer.badgeColor || '#e11d48')}" title="لون الخلفية">
                </div>
              `
              : '<div style="font-size:0.74rem;color:var(--hp-ink-muted);">اضغط على أي أيقونة لإضافتها للوحة وتخصيص لونها وخلفيتها الزجاجية.</div>'
          }
        `;
      } else {
        html = `
          <div class="nb-h-strip">
            <button type="button" class="nb-chip-btn is-active" data-nb-studio-act="add-overlay-url">
              ${iconHtml('link-2', 'hp-icon hp-icon-sm')}
              <span>ملصق أو أيقونة برابط</span>
            </button>
            <button type="button" class="nb-chip-btn" data-nb-studio-act="add-overlay-image">
              ${iconHtml('folder-plus', 'hp-icon hp-icon-sm')}
              <span>استيراد PNG/SVG من جهازك</span>
            </button>
          </div>
          ${
            isVecSel
              ? `
                <div class="nb-slider-row">
                  <span class="nb-slider-label">التدوير</span>
                  <input type="range" class="nb-range" data-nb-layer-range="rotation" min="-180" max="180" value="${Number(layer.rotation ?? 0)}">
                  <span class="nb-slider-val" data-nb-sval="rotation">${Number(layer.rotation ?? 0)}°</span>
                </div>
                <div class="nb-slider-row">
                  <span class="nb-slider-label">الشفافية</span>
                  <input type="range" class="nb-range" data-nb-layer-range="opacity" min="10" max="100" value="${Number(layer.opacity ?? 100)}">
                  <span class="nb-slider-val" data-nb-sval="opacity">${Number(layer.opacity ?? 100)}%</span>
                </div>
              `
              : '<div style="font-size:0.74rem;color:var(--hp-ink-muted);">يمكنك استيراد أي شعار أو أيقونة أو ملصق شفاف من رابط مباشر أو من هاتفك وإدارته كطبقة مستقلة.</div>'
          }
        `;
      }
    }

    // -------------------------------------------------------------------------
    // تبويب 6: لوحة الطبقات (الترتيب + القفل + الإخفاء + الحذف)
    // -------------------------------------------------------------------------
    else if (activeStudioTab === 'layers') {
      const reversed = [...studioScene.layers].reverse();
      html = `
        <div class="nb-h-strip">
          <button type="button" class="nb-chip-btn is-active" data-nb-studio-act="add-text">
            ${iconHtml('type', 'hp-icon hp-icon-sm')}
            <span>+ نص</span>
          </button>
          <button type="button" class="nb-chip-btn" data-nb-studio-act="add-overlay-url">
            ${iconHtml('link-2', 'hp-icon hp-icon-sm')}
            <span>+ صورة برابط</span>
          </button>
          <button type="button" class="nb-chip-btn" data-nb-studio-act="add-overlay-image">
            ${iconHtml('image-plus', 'hp-icon hp-icon-sm')}
            <span>+ صورة</span>
          </button>
          <button type="button" class="nb-chip-btn" data-nb-studio-act="publish-template">
            ${iconHtml('cloud-upload', 'hp-icon hp-icon-sm')}
            <span>نشر كقالب</span>
          </button>
        </div>

        ${
          reversed.length === 0
            ? '<div style="font-size:0.78rem;color:var(--hp-ink-muted);padding:10px 4px;">لا توجد طبقات فوق الخلفية بعد.</div>'
            : `
              <div class="nb-layers-list">
                ${reversed
                  .map((l) => {
                    const isSel = l.id === selectedLayerId;
                    const typeLabel =
                      l.type === 'text'
                        ? 'طبقة نص'
                        : l.type === 'vector'
                        ? 'أيقونة متجهة'
                        : l.isTemplateImage
                        ? 'قالب صورة'
                        : 'صورة تراكبية';
                    const thumbInner =
                      l.type === 'image' && l.src
                        ? `<img src="${escapeAttr(l.src)}" alt="">`
                        : l.type === 'vector'
                        ? buildVectorPreviewSvg(getVectorSpecById(l.vectorId), 'currentColor')
                        : iconHtml('type', 'hp-icon hp-icon-sm');

                    return `
                      <div
                        class="nb-layer-row ${isSel ? 'is-selected' : ''} ${l.locked ? 'is-locked' : ''} ${
                          l.visible === false ? 'is-hidden' : ''
                        }"
                        data-nb-layer-select="${escapeAttr(l.id)}"
                      >
                        <span class="nb-layer-thumb">${thumbInner}</span>
                        <div class="nb-layer-meta">
                          <span class="nb-layer-name">${escapeHtml(l.name || typeLabel)}</span>
                          <span class="nb-layer-sub">${typeLabel}${l.locked ? ' • مقفلة' : ''}</span>
                        </div>
                        <div class="nb-layer-actions">
                          <button type="button" class="nb-layer-btn" data-nb-layer-up="${escapeAttr(l.id)}" title="للأمام">${iconHtml('chevron-up', 'hp-icon hp-icon-sm')}</button>
                          <button type="button" class="nb-layer-btn" data-nb-layer-down="${escapeAttr(l.id)}" title="للخلف">${iconHtml('chevron-down', 'hp-icon hp-icon-sm')}</button>
                          <button type="button" class="nb-layer-btn ${l.locked ? 'is-locked' : ''}" data-nb-layer-lock="${escapeAttr(l.id)}" title="${l.locked ? 'فتح القفل' : 'قفل الطبقة'}">${iconHtml(l.locked ? 'lock' : 'unlock', 'hp-icon hp-icon-sm')}</button>
                          <button type="button" class="nb-layer-btn" data-nb-layer-vis="${escapeAttr(l.id)}" title="${l.visible === false ? 'إظهار' : 'إخفاء'}">${iconHtml(l.visible === false ? 'eye-off' : 'eye', 'hp-icon hp-icon-sm')}</button>
                          <button type="button" class="nb-layer-btn is-danger" data-nb-layer-del="${escapeAttr(l.id)}" title="حذف">${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      `;
    }

    bodyEl.innerHTML = html;
    renderIcons(bodyEl);
  };

  const renderStudioTrayUI = () => {
    const trayEl = container.querySelector('[data-nb-studio-tray]');
    if (!trayEl) return;
    trayEl.innerHTML = `
      ${buildSubtabsForStudioTab()}
      <div class="nb-tray-body" data-nb-tray-body></div>
    `;
    renderIcons(trayEl);
    renderStudioTrayBodyUI();
  };

  // ===========================================================================
  // 11. رسم الشاشة الكاملة حسب الخطوة النشطة (1 / 2 / 3)
  // ===========================================================================

  const buildStepStripHtml = () => {
    const steps = [
      { n: 1, label: 'الكتابة' },
      { n: 2, label: 'التفاصيل' },
      { n: 3, label: 'التصميم' },
    ];
    return `
      <div class="nb-step-strip" role="tablist" aria-label="خطوات النشر">
        ${steps
          .map(
            (s) => `
              <button
                type="button"
                role="tab"
                class="nb-step-pill ${
                  currentStep === s.n ? 'is-current' : currentStep > s.n ? 'is-done' : ''
                }"
                data-nb-goto-step="${s.n}"
                aria-selected="${currentStep === s.n ? 'true' : 'false'}"
              >
                <span class="nb-step-num">${s.n}</span>
                <span>${s.label}</span>
              </button>
            `
          )
          .join('')}
      </div>
    `;
  };

  const renderCurrentStep = () => {
    if (disposed) return;

    syncStudioViewportLock();

    const stepClass =
      currentStep === 2 ? 'is-step-details' : currentStep === 3 ? 'is-step-media' : '';

    let contentHtml = '';

    // -------------------------------------------------------------------------
    // الخطوة 1: الدفتر الأبيض السريع للكتابة الحرة
    // -------------------------------------------------------------------------
    if (currentStep === 1) {
      const initialHtml = buildInitialEditorHtml(form);
      contentHtml = `
        <header class="nb-top">
          <button type="button" class="nb-top-icon-btn" data-nb-action="exit-notebook" aria-label="رجوع">
            ${iconHtml('chevron-right', 'hp-icon')}
          </button>

          <div class="nb-top-title-wrap">
            ${buildStepStripHtml()}
          </div>

          <div class="nb-top-actions">
            <button
              type="button"
              class="nb-top-icon-btn ${readPreviewMode ? 'is-active' : ''}"
              data-nb-action="toggle-read-mode"
              aria-label="وضع القراءة والمعاينة"
              title="معاينة القراءة"
            >
              ${iconHtml(readPreviewMode ? 'pen-line' : 'book-open', 'hp-icon hp-icon-sm')}
            </button>
            <button
              type="button"
              class="nb-top-icon-btn"
              data-nb-action="quick-save-draft"
              aria-label="حفظ مسودة"
              title="حفظ مسودة سحابياً"
            >
              ${iconHtml('save', 'hp-icon hp-icon-sm')}
            </button>
            <button
              type="button"
              class="nb-top-icon-btn"
              data-nb-action="new-blank"
              aria-label="مادة جديدة فارغة"
              title="تفريغ والبدء من جديد"
            >
              ${iconHtml('file-plus-2', 'hp-icon hp-icon-sm')}
            </button>
          </div>
        </header>

        <div class="nb-micro-meta">
          <span class="nb-micro-status">
            <span class="nb-micro-dot" data-nb-micro-dot></span>
            <span data-nb-micro-status>${escapeHtml(saveStateLabel)}</span>
          </span>
          <span data-nb-micro-words></span>
        </div>

        <div class="nb-paper-wrap">
          <textarea
            id="nb-paper-title"
            class="nb-paper-title-area"
            rows="1"
            maxlength="180"
            placeholder="العنوان الصحفي"
          >${escapeHtml(form.title)}</textarea>

          <div class="nb-paper-divider" aria-hidden="true"></div>

          ${
            readPreviewMode
              ? `
                <article class="nb-read-preview">
                  ${
                    renderBodyToSafeHtml(form.body) ||
                    '<p style="color:#a3959e;">لا يوجد نص مكتوب للمعاينة بعد.</p>'
                  }
                </article>
              `
              : `
                <div
                  id="nb-paper-editor"
                  class="nb-paper-editor"
                  contenteditable="true"
                  spellcheck="true"
                  style="--nb-editor-font-size:${form.editorFontSize}px;"
                  data-placeholder="ابدأ كتابة المنشور هنا..."
                >${initialHtml}</div>
              `
          }
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // الخطوة 2: التفاصيل المرنة (كافة البيانات اختيارية + لوحة إدارة للإدارة فقط)
    // -------------------------------------------------------------------------
    else if (currentStep === 2) {
      const sourceChipsHtml = suggestedSources
        .map(
          (src) =>
            `<button type="button" class="nb-chip-btn ${
              form.sourceLabel === src ? 'is-active' : ''
            }" data-nb-source-chip="${escapeAttr(src)}">${escapeHtml(src)}</button>`
        )
        .join('');

      const isPersonalAuthor = form.authorVisibility === AUTHOR_VISIBILITY.PERSONAL;

      contentHtml = `
        <header class="nb-top">
          <button type="button" class="nb-top-icon-btn" data-nb-goto-step="1" aria-label="العودة للكتابة">
            ${iconHtml('chevron-right', 'hp-icon')}
          </button>
          <div class="nb-top-title-wrap">
            ${buildStepStripHtml()}
          </div>
          <div class="nb-top-actions">
            <button type="button" class="nb-top-icon-btn" data-nb-action="exit-notebook" aria-label="إغلاق الدفتر">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>
        </header>

        <div class="nb-step-body">
          ${
            !canPublishDirect
              ? `
                <div class="nb-governance-pill">
                  ${iconHtml('shield-alert', 'hp-icon hp-icon-sm')}
                  <span>
                    ${
                      forceReview
                        ? 'وضع المراجعة الإلزامية مفعّل لحسابك؛ ستُرسل المادة لغرفة المراجعة للاعتماد.'
                        : 'ستُرسل المادة لغرفة المراجعة لاعتمادها ونشرها من فريق التحرير.'
                    }
                  </span>
                </div>
              `
              : ''
          }

          <section class="nb-card">
            <div class="nb-card-head">
              <h2 class="nb-card-title">
                ${iconHtml('layers', 'hp-icon hp-icon-sm')}
                <span>التصنيف والميدان</span>
              </h2>
              ${
                canManageSections
                  ? `
                    <button
                      type="button"
                      class="nb-admin-manage-btn"
                      data-nb-action="manage-sections"
                    >
                      ${iconHtml('sliders-horizontal', 'hp-icon hp-icon-sm')}
                      <span>إدارة الأقسام والفروع</span>
                    </button>
                  `
                  : ''
              }
            </div>

            <div class="nb-optional-hint">
              ${iconHtml('sparkles', 'hp-icon hp-icon-sm')}
              <span>جميع الحقول هنا اختيارية بالكامل؛ اختر فقط ما يناسب مادتك أو اتركها عامة.</span>
            </div>

            <div class="nb-two-cols">
              <div class="nb-field">
                <span class="nb-label">
                  <span>القسم الرئيسي</span>
                  <span class="nb-opt-tag">اختياري</span>
                </span>
                <div class="nb-picker-wrap">
                  <button type="button" class="nb-picker-trigger" data-nb-open-picker="section">
                    <span class="nb-picker-main">
                      <span class="nb-picker-ico">${iconHtml('folder', 'hp-icon hp-icon-sm')}</span>
                      <span class="nb-picker-text">
                        <span class="nb-picker-val" data-nb-val-section></span>
                        <span class="nb-picker-sub" data-nb-sub-section></span>
                      </span>
                    </span>
                    ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
                  </button>
                  <button
                    type="button"
                    class="nb-picker-clear-btn"
                    data-nb-clear-picker="section"
                    title="إلغاء القسم (عام)"
                    aria-label="إلغاء القسم"
                    hidden
                  >${iconHtml('x', 'hp-icon hp-icon-sm')}</button>
                </div>
              </div>

              <div class="nb-field">
                <span class="nb-label">
                  <span>التصنيف الفرعي</span>
                  <span class="nb-opt-tag">اختياري</span>
                </span>
                <div class="nb-picker-wrap">
                  <button type="button" class="nb-picker-trigger" data-nb-open-picker="subcategory">
                    <span class="nb-picker-main">
                      <span class="nb-picker-ico">${iconHtml('tag', 'hp-icon hp-icon-sm')}</span>
                      <span class="nb-picker-text">
                        <span class="nb-picker-val" data-nb-val-sub></span>
                        <span class="nb-picker-sub" data-nb-sub-sub></span>
                      </span>
                    </span>
                    ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
                  </button>
                  <button
                    type="button"
                    class="nb-picker-clear-btn"
                    data-nb-clear-picker="subcategory"
                    title="إلغاء التصنيف الفرعي"
                    aria-label="إلغاء التصنيف الفرعي"
                    hidden
                  >${iconHtml('x', 'hp-icon hp-icon-sm')}</button>
                </div>
              </div>
            </div>

            <div class="nb-field">
              <span class="nb-label">
                <span>المحافظة اليمنية</span>
                <span class="nb-opt-tag">اختياري</span>
              </span>
              <div class="nb-picker-wrap">
                <button type="button" class="nb-picker-trigger" data-nb-open-picker="governorate">
                  <span class="nb-picker-main">
                    <span class="nb-picker-ico">${iconHtml('map-pin', 'hp-icon hp-icon-sm')}</span>
                    <span class="nb-picker-text">
                      <span class="nb-picker-val" data-nb-val-gov></span>
                      <span class="nb-picker-sub" data-nb-sub-gov></span>
                    </span>
                  </span>
                  ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
                </button>
                <button
                  type="button"
                  class="nb-picker-clear-btn"
                  data-nb-clear-picker="governorate"
                  title="إلغاء المحافظة (عام)"
                  aria-label="إلغاء المحافظة"
                  hidden
                >${iconHtml('x', 'hp-icon hp-icon-sm')}</button>
              </div>
            </div>
          </section>

          <section class="nb-card">
            <h2 class="nb-card-title">
              ${iconHtml('shield-check', 'hp-icon hp-icon-sm')}
              <span>خيارات النشر والسرية</span>
            </h2>

            ${
              allowBreaking
                ? `
                  <div class="nb-switch-row ${form.isBreaking ? 'is-highlighted' : ''}" data-nb-breaking-row>
                    <div>
                      <div class="nb-switch-title">
                        ${iconHtml('zap', 'hp-icon hp-icon-sm')}
                        <span>خبر عاجل</span>
                      </div>
                      <div class="nb-switch-desc">يُبرز الخبر في شريط الأخبار العاجلة بالموقع.</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      class="nb-switch"
                      data-nb-switch="breaking"
                      aria-checked="${form.isBreaking ? 'true' : 'false'}"
                      aria-label="تفعيل حالة الخبر العاجل"
                    ></button>
                  </div>
                `
                : ''
            }

            <div class="nb-switch-row ${isPersonalAuthor ? 'is-highlighted' : ''}" data-nb-author-row>
              <div>
                <div class="nb-switch-title">
                  ${iconHtml(isPersonalAuthor ? 'eye' : 'eye-off', 'hp-icon hp-icon-sm')}
                  <span>إظهار اسمي الشخصي على المنشور</span>
                </div>
                <div class="nb-switch-desc" data-nb-author-desc>
                  ${
                    isPersonalAuthor
                      ? `سيُنشر باسمك الشخصي: ${escapeHtml(displayName)}`
                      : `الافتراضي النشط: يُنشر باسم «${escapeHtml(ORG_INFO.defaultAuthorName)}»`
                  }
                </div>
              </div>
              <button
                type="button"
                role="switch"
                class="nb-switch"
                data-nb-switch="author-visibility"
                aria-checked="${isPersonalAuthor ? 'true' : 'false'}"
                aria-label="إظهار الاسم الشخصي"
              ></button>
            </div>

            ${
              canPublishDirect
                ? `
                  <button
                    type="button"
                    class="nb-cal-trigger ${form.scheduledForIso ? 'is-scheduled' : ''}"
                    data-nb-action="open-calendar"
                  >
                    <span class="nb-cal-trigger-main">
                      ${iconHtml('calendar-clock', 'hp-icon')}
                      <span style="min-width:0;">
                        <span class="nb-cal-trigger-label" data-nb-cal-label></span>
                        <span class="nb-cal-trigger-sub" data-nb-cal-sub style="display:block;"></span>
                      </span>
                    </span>
                    ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
                  </button>
                `
                : ''
            }
          </section>

          <section class="nb-card">
            <h2 class="nb-card-title">
              ${iconHtml('radio', 'hp-icon hp-icon-sm')}
              <span>المصدر والوسوم</span>
            </h2>

            <div class="nb-field">
              <label class="nb-label" for="nb-source">
                <span>المصدر التحريري</span>
                <span class="nb-opt-tag">اختياري</span>
              </label>
              <input
                id="nb-source"
                type="text"
                class="nb-input"
                maxlength="120"
                value="${escapeAttr(form.sourceLabel)}"
                placeholder="مثال: حجرية برس — خاص"
              >
              <div class="nb-chips-wrap">${sourceChipsHtml}</div>
            </div>

            <div class="nb-field">
              <label class="nb-label" for="nb-tag-input">
                <span>الوسوم (Tags)</span>
                <span class="nb-opt-tag">اختياري</span>
              </label>
              <div class="nb-tag-row">
                <input
                  id="nb-tag-input"
                  type="text"
                  class="nb-input"
                  maxlength="40"
                  placeholder="أضف وسماً ثم اضغط إضافة"
                >
                <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-nb-action="add-tag">
                  ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                  <span>إضافة</span>
                </button>
              </div>
              <div class="nb-chips-wrap" data-nb-tags-list></div>
            </div>

            <details class="nb-details-fold" ${form.lead || form.reviewNote || form.coverImageCaption || form.youtubeUrl ? 'open' : ''}>
              <summary>
                <span>خيارات إضافية (مقدمة / تعليق صورة / فيديو يوتيوب / ملاحظة المراجعة)</span>
                ${iconHtml('chevron-down', 'hp-icon hp-icon-sm')}
              </summary>
              <div class="nb-details-fold-body">
                <div class="nb-field">
                  <label class="nb-label" for="nb-lead">ملخص أو مقدمة مخصصة (اختياري)</label>
                  <textarea
                    id="nb-lead"
                    class="nb-textarea"
                    maxlength="420"
                    placeholder="إذا تركته فارغاً سيُستخلص الملخص تلقائياً من أول فقرة..."
                  >${escapeHtml(form.lead)}</textarea>
                </div>

                <div class="nb-field">
                  <label class="nb-label" for="nb-cover-caption">وصف الصورة البارزة (اختياري)</label>
                  <input
                    id="nb-cover-caption"
                    type="text"
                    class="nb-input"
                    maxlength="220"
                    value="${escapeAttr(form.coverImageCaption)}"
                    placeholder="تعليق يظهر أسفل غلاف الخبر"
                  >
                </div>

                <div class="nb-field">
                  <label class="nb-label" for="nb-youtube-url">رابط فيديو يوتيوب (اختياري)</label>
                  <input
                    id="nb-youtube-url"
                    type="url"
                    dir="ltr"
                    class="nb-input"
                    maxlength="300"
                    value="${escapeAttr(form.youtubeUrl)}"
                    placeholder="https://www.youtube.com/shorts/..."
                  >
                </div>

                <div class="nb-field">
                  <label class="nb-label" for="nb-review-note">ملاحظة داخلية لغرفة المراجعة (اختياري)</label>
                  <input
                    id="nb-review-note"
                    type="text"
                    class="nb-input"
                    maxlength="300"
                    value="${escapeAttr(form.reviewNote)}"
                    placeholder="ملاحظة للمدقق لا تظهر للجمهور"
                  >
                </div>
              </div>
            </details>
          </section>
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // الخطوة 3: شاشة التصميم الثابتة بلا تمرير (روح Canva في جسد PixelLab)
    // -------------------------------------------------------------------------
    else {
      contentHtml = `
        <div class="nb-studio-shell">
          <header class="nb-studio-toolbar">
            <div class="nb-studio-tb-group">
              <button type="button" class="nb-top-icon-btn" data-nb-goto-step="2" aria-label="العودة للتفاصيل" title="التفاصيل">
                ${iconHtml('chevron-right', 'hp-icon')}
              </button>
              <button type="button" class="nb-top-icon-btn" data-nb-studio-act="undo" aria-label="تراجع" title="تراجع">
                ${iconHtml('undo-2', 'hp-icon hp-icon-sm')}
              </button>
              <button type="button" class="nb-top-icon-btn" data-nb-studio-act="redo" aria-label="إعادة" title="إعادة">
                ${iconHtml('redo-2', 'hp-icon hp-icon-sm')}
              </button>
              <button type="button" class="nb-top-icon-btn" data-nb-studio-nav="layers" aria-label="الطبقات" title="لوحة الطبقات">
                ${iconHtml('layers', 'hp-icon hp-icon-sm')}
                <span class="nb-top-badge-count" data-nb-layers-count hidden>0</span>
              </button>
            </div>

            <div class="nb-studio-tb-group">
              <button type="button" class="nb-studio-pill-btn" data-nb-studio-act="publish-template" title="حفظ ونشر كقالب للفريق">
                ${iconHtml('cloud-upload', 'hp-icon hp-icon-sm')}
                <span>قالب للفريق</span>
              </button>
              <button type="button" class="nb-studio-pill-btn is-solid" data-nb-studio-act="apply-cover" title="اعتماد التصميم كغلاف للخبر">
                ${iconHtml('check', 'hp-icon hp-icon-sm')}
                <span>اعتماد الغلاف</span>
              </button>
              <button type="button" class="nb-top-icon-btn" data-nb-action="exit-notebook" aria-label="إغلاق الدفتر" title="إغلاق">
                ${iconHtml('x', 'hp-icon hp-icon-sm')}
              </button>
            </div>
          </header>

          <div class="nb-studio-stage-wrap">
            <div data-nb-stage-hud-host></div>

            <div class="nb-canvas-frame">
              <canvas id="nb-studio-canvas" width="${studioScene.width}" height="${studioScene.height}"></canvas>
            </div>

            <div class="nb-stage-status-chip" data-nb-stage-status hidden>
              ${iconHtml('check-circle-2', 'hp-icon hp-icon-sm')}
              <span data-nb-stage-status-txt>غلاف الخبر معتمد</span>
            </div>

            <div data-nb-nudge-host></div>
          </div>

          <section class="nb-studio-tray" data-nb-studio-tray></section>

          <nav class="nb-studio-nav" aria-label="أدوات محرر التصميم">
            ${[
              { id: 'templates', label: 'قوالب', icon: 'layout-grid' },
              { id: 'bg', label: 'خلفية', icon: 'palette' },
              { id: 'text', label: 'نص', icon: 'type' },
              { id: 'image', label: 'صورة', icon: 'image' },
              { id: 'resources', label: 'الشعارات', icon: 'award' },
              { id: 'layers', label: 'طبقات', icon: 'layers' },
            ]
              .map(
                (tab) => `
                  <button
                    type="button"
                    class="nb-studio-nav-btn ${activeStudioTab === tab.id ? 'is-active' : ''}"
                    data-nb-studio-nav="${tab.id}"
                  >
                    ${iconHtml(tab.icon, 'hp-icon hp-icon-sm')}
                    <span>${tab.label}</span>
                  </button>
                `
              )
              .join('')}
          </nav>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="nb-app ${stepClass}">
        ${contentHtml}
        <input type="file" id="nb-inline-file" accept="image/*" hidden>
        <input type="file" id="nb-studio-file" accept="image/*,.svg" hidden>
      </div>
    `;

    renderIcons(container);

    if (currentStep === 1) {
      const titleEl = container.querySelector('#nb-paper-title');
      autoResizeTextarea(titleEl);
      updateMicroMetaUI();
    } else if (currentStep === 2) {
      renderStep2PickersUI();
      renderTagsUI();
      renderScheduleButtonUI();
    } else if (currentStep === 3) {
      renderStudioTrayUI();
      renderStudioStageOverlaysUI();
      updateStudioToolbarUI();
      scheduleStudioCanvasRedraw();
      bindCanvasPointerEvents();
    }

    syncAdaptiveDockForStep();
  };

  // ===========================================================================
  // 12. التفاعل المباشر باللمس والسحب على لوحة Canvas (الخطوة 3 — صامت مع المقفلة)
  // ===========================================================================

  let dragSession = null;
  let lastTapMeta = { id: '', time: 0 };

  const clientToCanvasCoords = (canvas, clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const bindCanvasPointerEvents = () => {
    const canvas = container.querySelector('#nb-studio-canvas');
    if (!(canvas instanceof HTMLCanvasElement)) return;

    canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      const pt = clientToCanvasCoords(canvas, ev.clientX, ev.clientY);

      // تجاهل الطبقات المقفلة بصمت تام وتمرير اللمس تلقائياً إلى الطبقات المفتوحة
      const hit = hitTestStudioHitBoxes(
        lastHitBoxes.filter((b) => !b.locked),
        pt.x,
        pt.y
      );

      if (!hit) {
        if (selectedLayerId) {
          selectStudioLayer('');
        }
        return;
      }

      const now = Date.now();
      const isDoubleTap = lastTapMeta.id === hit.id && now - lastTapMeta.time < 340;
      lastTapMeta = { id: hit.id, time: now };

      const targetLayer = studioScene.layers.find((l) => l.id === hit.id);
      if (!targetLayer || targetLayer.locked) return;

      if (selectedLayerId !== hit.id) {
        selectStudioLayer(hit.id, { autoSwitchTab: true });
      }

      if (isDoubleTap && targetLayer.type === 'text') {
        editSelectedTextLayerFlow();
        return;
      }

      try {
        canvas.setPointerCapture(ev.pointerId);
      } catch {
        // تجاهل
      }

      dragSession = {
        pointerId: ev.pointerId,
        layerId: targetLayer.id,
        startCanvasX: pt.x,
        startCanvasY: pt.y,
        origX: Number(targetLayer.x) || 50,
        origY: Number(targetLayer.y) || 50,
        moved: false,
      };
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!dragSession || dragSession.pointerId !== ev.pointerId) return;
      const layer = studioScene.layers.find((l) => l.id === dragSession.layerId);
      if (!layer || layer.locked) return;

      const pt = clientToCanvasCoords(canvas, ev.clientX, ev.clientY);
      const dxPct = ((pt.x - dragSession.startCanvasX) / canvas.width) * 100;
      const dyPct = ((pt.y - dragSession.startCanvasY) / canvas.height) * 100;

      if (Math.abs(dxPct) > 0.2 || Math.abs(dyPct) > 0.2) {
        dragSession.moved = true;
      }

      const rawX = Math.max(-10, Math.min(110, dragSession.origX + dxPct));
      const rawY = Math.max(-10, Math.min(110, dragSession.origY + dyPct));
      const snapped = computeMagneticSnap(rawX, rawY, 1.8);

      layer.x = Number(snapped.x.toFixed(2));
      layer.y = Number(snapped.y.toFixed(2));
      activeSnapGuides = snapped.guides;
      scheduleStudioCanvasRedraw();
    });

    const endDrag = (ev) => {
      if (!dragSession || dragSession.pointerId !== ev.pointerId) return;
      const wasMoved = dragSession.moved;
      dragSession = null;
      activeSnapGuides = null;
      try {
        canvas.releasePointerCapture(ev.pointerId);
      } catch {
        // تجاهل
      }
      if (wasMoved) {
        commitStudioChange({ recordHistory: true, updateTray: false, updateHud: false });
      } else {
        scheduleStudioCanvasRedraw();
      }
    };

    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  };

  renderCurrentStep();

  // ===========================================================================
  // 13. معالجة كافة أحداث التفاعل في الخطوات الثلاث
  // ===========================================================================

  const handleTagAdd = () => {
    const tagInput = container.querySelector('#nb-tag-input');
    if (!(tagInput instanceof HTMLInputElement)) return;
    const raw = tagInput.value.trim();
    if (!raw) return;
    form.tags = normalizeTags([...form.tags, raw]);
    tagInput.value = '';
    renderTagsUI();
    scheduleLocalAutosave();
  };

  const setValLabelText = (key, text) => {
    const el = container.querySelector(`[data-nb-sval="${key}"]`);
    if (el) el.textContent = text;
  };

  const onInput = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    // --- الخطوة 1 ---
    if (target.id === 'nb-paper-title' && target instanceof HTMLTextAreaElement) {
      form.title = target.value;
      autoResizeTextarea(target);
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-paper-editor') {
      captureEditorSelection();
      syncEditorToForm();
      if (activePopoverName) {
        activePopoverName = '';
        setAdaptiveDockPopover('');
        syncAdaptiveDockForStep();
      }
      continuousKeystrokes += 1;
      if (continuousKeystrokes >= 18 && !dockCollapsedForTyping) {
        dockCollapsedForTyping = true;
        setAdaptiveDockCollapsed(true, { revealLabel: 'أدوات التنسيق' });
      }
      return;
    }

    // --- الخطوة 2 ---
    if (target.id === 'nb-source' && target instanceof HTMLInputElement) {
      form.sourceLabel = target.value;
      scheduleLocalAutosave();
      return;
    }
    if (target.id === 'nb-lead' && target instanceof HTMLTextAreaElement) {
      form.lead = target.value;
      scheduleLocalAutosave();
      return;
    }
    if (target.id === 'nb-review-note' && target instanceof HTMLInputElement) {
      form.reviewNote = target.value;
      scheduleLocalAutosave();
      return;
    }
    if (target.id === 'nb-cover-caption' && target instanceof HTMLInputElement) {
      form.coverImageCaption = target.value;
      scheduleLocalAutosave();
      return;
    }
    if (target.id === 'nb-youtube-url' && target instanceof HTMLInputElement) {
      form.youtubeUrl = target.value;
      scheduleLocalAutosave();
      return;
    }

    // --- الخطوة 3: البحث الحي، الشعار المتكيّف، والمنزلقات والألوان ---
    if (target.id === 'nb-studio-tpl-search' && target instanceof HTMLInputElement) {
      templateQuery = target.value;
      renderStudioTrayBodyUI();
      const reopened = container.querySelector('#nb-studio-tpl-search');
      if (reopened instanceof HTMLInputElement) {
        reopened.focus();
        reopened.setSelectionRange(reopened.value.length, reopened.value.length);
      }
      return;
    }

    if (target instanceof HTMLInputElement) {
      const wmRange = target.getAttribute('data-nb-wm-range');
      if (wmRange) {
        const val = Number(target.value);
        studioScene.watermark = createDefaultWatermark({
          ...studioScene.watermark,
          [wmRange]: val,
        });
        setValLabelText(`wm-${wmRange}`, `${val}%`);
        studioDirtySinceCoverSync = true;
        scheduleStudioCanvasRedraw();
        return;
      }

      const bgRange = target.getAttribute('data-nb-bg-range');
      if (bgRange) {
        const val = Number(target.value);
        studioScene.background[bgRange] = val;
        const unit =
          bgRange === 'angle' ? '°' : bgRange === 'imageBlur' ? 'px' : bgRange.includes('Offset') ? '' : '%';
        setValLabelText(`bg-${bgRange}`, `${val}${unit}`);
        studioDirtySinceCoverSync = true;
        scheduleStudioCanvasRedraw();
        return;
      }

      const bgCol = target.getAttribute('data-nb-bg-color');
      if (bgCol) {
        studioScene.background[bgCol] = target.value;
        studioDirtySinceCoverSync = true;
        scheduleStudioCanvasRedraw();
        return;
      }

      const layerRange = target.getAttribute('data-nb-layer-range');
      if (layerRange) {
        const layer = getSelectedLayer();
        if (!layer || layer.locked) return;
        const val = Number(target.value);
        if (layerRange === 'lineHeight') {
          layer.lineHeight = val / 100;
          setValLabelText('lineHeight', layer.lineHeight.toFixed(2));
        } else {
          layer[layerRange] = val;
          const unit =
            layerRange === 'rotation'
              ? '°'
              : ['fontSize', 'strokeWidth', 'bgRadius', 'borderWidth', 'shadowBlur'].includes(layerRange)
              ? 'px'
              : layerRange === 'curve'
              ? ''
              : '%';
          setValLabelText(layerRange, `${val}${unit}`);
        }
        studioDirtySinceCoverSync = true;
        scheduleStudioCanvasRedraw();
        return;
      }

      const layerCol = target.getAttribute('data-nb-layer-color');
      if (layerCol) {
        const layer = getSelectedLayer();
        if (!layer || layer.locked) return;
        layer[layerCol] = target.value;
        studioDirtySinceCoverSync = true;
        scheduleStudioCanvasRedraw();
        return;
      }

      const gfRange = target.getAttribute('data-nb-glass-range');
      if (gfRange) {
        const layer = getSelectedLayer();
        if (!layer || layer.type !== 'image' || layer.locked) return;
        const val = Number(target.value);
        layer.glassFrame = layer.glassFrame || { enabled: true };
        layer.glassFrame[gfRange] = val;
        const unit = gfRange === 'opacity' ? '%' : 'px';
        setValLabelText(`gf-${gfRange}`, `${val}${unit}`);
        studioDirtySinceCoverSync = true;
        scheduleStudioCanvasRedraw();
      }
    }
  };

  const onChange = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      const checkRow = target.closest('.nb-check-item');
      if (checkRow) {
        checkRow.classList.toggle('is-checked', target.checked);
        syncEditorToForm();
      }
      return;
    }

    if (target.id === 'nb-inline-file' && target instanceof HTMLInputElement) {
      const picked = target.files?.[0];
      target.value = '';
      if (picked) handleInlineImageUploadFile(picked);
      return;
    }

    if (target.id === 'nb-studio-file' && target instanceof HTMLInputElement) {
      const picked = target.files?.[0];
      target.value = '';
      if (picked) handleStudioImagePicked(picked);
      return;
    }

    if (target instanceof HTMLInputElement && target.hasAttribute('data-nb-wm-range')) {
      persistWatermarkPreference();
      commitStudioChange({ recordHistory: true, updateTray: false, updateHud: false });
      return;
    }

    // حفظ لقطة التراجع (History) بعد إفلات المنزلق أو منتقي اللون في الخطوة 3
    if (
      target instanceof HTMLInputElement &&
      (target.hasAttribute('data-nb-bg-range') ||
        target.hasAttribute('data-nb-bg-color') ||
        target.hasAttribute('data-nb-layer-range') ||
        target.hasAttribute('data-nb-layer-color') ||
        target.hasAttribute('data-nb-glass-range'))
    ) {
      commitStudioChange({ recordHistory: true, updateTray: false, updateHud: false });
    }
  };

  const onKeydown = (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.id === 'nb-tag-input' && event.key === 'Enter') {
      event.preventDefault();
      handleTagAdd();
      return;
    }
    if (target instanceof HTMLTextAreaElement && target.id === 'nb-paper-title' && event.key === 'Enter') {
      event.preventDefault();
      const ed = container.querySelector('#nb-paper-editor');
      if (ed instanceof HTMLElement) ed.focus();
    }
  };

  const onKeyupOrPointerUp = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target && target.closest('#nb-paper-editor')) {
      captureEditorSelection();
    }
  };

  const onClick = async (event) => {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl) return;

    // 1) التنقل بين الخطوات الثلاث
    const stepBtn = targetEl.closest('[data-nb-goto-step]');
    if (stepBtn instanceof HTMLButtonElement) {
      goToStep(Number.parseInt(stepBtn.getAttribute('data-nb-goto-step') || '1', 10));
      return;
    }

    // 2) زر المسح السريع للحقول الاختيارية في الخطوة 2
    const clearPickerBtn = targetEl.closest('[data-nb-clear-picker]');
    if (clearPickerBtn instanceof HTMLButtonElement) {
      const kind = clearPickerBtn.getAttribute('data-nb-clear-picker');
      if (kind === 'section') {
        form.sectionId = '';
        form.subcategory = '';
      } else if (kind === 'subcategory') {
        form.subcategory = '';
      } else if (kind === 'governorate') {
        form.governorateId = '';
      }
      renderStep2PickersUI();
      scheduleLocalAutosave();
      return;
    }

    // 3) القوائم الزجاجية المخصّصة في الخطوة 2 (كافة الخيارات اختيارية بالكامل)
    const pickerBtn = targetEl.closest('[data-nb-open-picker]');
    if (pickerBtn instanceof HTMLButtonElement) {
      const kind = pickerBtn.getAttribute('data-nb-open-picker');
      const liveSections = getLiveSections();

      if (kind === 'section') {
        const picked = await openGlassPickerSheet({
          title: 'القسم الرئيسي (اختياري)',
          icon: 'folder',
          selectedValue: form.sectionId,
          searchable: liveSections.length > 5,
          searchPlaceholder: 'ابحث باسم القسم...',
          options: [
            {
              value: '',
              label: 'عام (بدون قسم محدد)',
              sub: 'نشر مرن بدون ربط بقسم معيّن',
              badge: 'اختياري',
            },
            ...liveSections.map((s) => ({
              value: s.id,
              label: s.name,
              sub:
                Array.isArray(s.subcategories) && s.subcategories.length > 0
                  ? `${s.subcategories.length} تصنيفات فرعية`
                  : 'قسم رئيسي بدون فروع',
            })),
          ],
        });
        if (picked !== null && !disposed) {
          form.sectionId = picked;
          ensureValidOptionalClassification();
          renderStep2PickersUI();
          scheduleLocalAutosave();
        }
        return;
      }

      if (kind === 'subcategory') {
        const activeSec = form.sectionId
          ? liveSections.find((s) => s.id === form.sectionId)
          : null;
        if (!activeSec) {
          showToast('اختر قسماً رئيسياً أولاً لعرض فروعه، أو اتركه عاماً.', {
            type: 'info',
            duration: 2800,
          });
          return;
        }
        const subs = Array.isArray(activeSec.subcategories) ? activeSec.subcategories : [];
        const options = [
          {
            value: '',
            label: 'عام (بدون فرع محدد)',
            sub: `النشر تحت قسم «${activeSec.name}» مباشرة`,
            badge: 'اختياري',
          },
          ...subs.map((sub) => ({ value: sub, label: sub })),
        ];
        const picked = await openGlassPickerSheet({
          title: `التصنيف الفرعي — ${activeSec.name}`,
          icon: 'tag',
          selectedValue: form.subcategory,
          searchable: subs.length > 6,
          searchPlaceholder: 'ابحث في الفروع...',
          options,
        });
        if (picked !== null && !disposed) {
          form.subcategory = picked;
          renderStep2PickersUI();
          scheduleLocalAutosave();
        }
        return;
      }

      if (kind === 'governorate') {
        const picked = await openGlassPickerSheet({
          title: 'المحافظة اليمنية (اختياري)',
          icon: 'map-pin',
          selectedValue: form.governorateId,
          searchable: true,
          searchPlaceholder: 'ابحث باسم المحافظة...',
          options: [
            {
              value: '',
              label: 'عام (بدون محافظة)',
              sub: 'مناسب للمواد التقنية والثقافية والعامة',
              badge: 'اختياري',
            },
            ...YEMEN_GOVERNORATES.map((g) => ({
              value: g.id,
              label: g.name,
              sub: `المنطقة ${g.region}`,
              badge: g.featured ? 'رئيسية' : '',
            })),
          ],
        });
        if (picked !== null && !disposed) {
          form.governorateId = picked;
          renderStep2PickersUI();
          scheduleLocalAutosave();
        }
        return;
      }
    }

    // 4) تبويبات الاستوديو السفلية والفرعية في الخطوة 3
    const studioNavBtn = targetEl.closest('[data-nb-studio-nav]');
    if (studioNavBtn instanceof HTMLButtonElement) {
      const nextTab = studioNavBtn.getAttribute('data-nb-studio-nav');
      if (nextTab) {
        activeStudioTab = nextTab;
        renderStudioNavActiveState();
        renderStudioTrayUI();
      }
      return;
    }

    const studioSubBtn = targetEl.closest('[data-nb-studio-subtab]');
    if (studioSubBtn instanceof HTMLButtonElement) {
      const nextSub = studioSubBtn.getAttribute('data-nb-studio-subtab');
      if (nextSub) {
        activeStudioSubTab[activeStudioTab] = nextSub;
        renderStudioTrayUI();
      }
      return;
    }

    // 5) اختصارات الشعار المتكيّف السريع (الاختيار بالاسم + الموضع + الخلفية الزجاجية)
    const wmLogoChip = targetEl.closest('[data-nb-wm-logo-chip]');
    if (wmLogoChip instanceof HTMLButtonElement) {
      const logoId = wmLogoChip.getAttribute('data-nb-wm-logo-chip') || '';
      const found = cloudLogos.find((l) => l.id === logoId);
      if (found) {
        applyCloudLogoToWatermark(found, { enable: true });
      }
      return;
    }

    const wmPosBtn = targetEl.closest('[data-nb-wm-pos]');
    if (wmPosBtn instanceof HTMLButtonElement) {
      studioScene.watermark = createDefaultWatermark({
        ...studioScene.watermark,
        position: wmPosBtn.getAttribute('data-nb-wm-pos') || 'top-left',
      });
      persistWatermarkPreference();
      commitStudioChange({ recordHistory: true, updateTray: true });
      return;
    }

    const wmBgBtn = targetEl.closest('[data-nb-wm-backdrop]');
    if (wmBgBtn instanceof HTMLButtonElement) {
      studioScene.watermark = createDefaultWatermark({
        ...studioScene.watermark,
        backdrop: wmBgBtn.getAttribute('data-nb-wm-backdrop') || 'none',
      });
      persistWatermarkPreference();
      commitStudioChange({ recordHistory: true, updateTray: true });
      return;
    }

    // 6) أسهم التحريك الدقيق (Nudge)
    const nudgeBtn = targetEl.closest('[data-nb-nudge]');
    if (nudgeBtn instanceof HTMLButtonElement) {
      const layer = getSelectedLayer();
      if (!layer || layer.locked) return;
      const [dx, dy] = (nudgeBtn.getAttribute('data-nb-nudge') || '0,0').split(',').map(Number);
      layer.x = Math.max(-10, Math.min(110, Number(layer.x || 50) + (dx || 0)));
      layer.y = Math.max(-10, Math.min(110, Number(layer.y || 50) + (dy || 0)));
      commitStudioChange({ recordHistory: true, updateTray: false, updateHud: false });
      return;
    }

    // 7) القوالب السحابية: تطبيق، تثبيت، حذف/إخفاء ذكي
    const applyTplBtn = targetEl.closest('[data-nb-apply-tpl]');
    if (applyTplBtn instanceof HTMLButtonElement) {
      const tpl = cloudTemplates.find((t) => t.id === applyTplBtn.getAttribute('data-nb-apply-tpl'));
      if (tpl) applyCloudTemplateToStudio(tpl);
      return;
    }

    const pinTplBtn = targetEl.closest('[data-nb-pin-tpl]');
    if (pinTplBtn instanceof HTMLButtonElement) {
      const id = pinTplBtn.getAttribute('data-nb-pin-tpl') || '';
      const nowPinned = toggleUserPinnedTemplate(id);
      await refreshCloudTemplates();
      showToast(nowPinned ? 'تم تثبيت القالب في قائمتك.' : 'تم إلغاء تثبيت القالب.', {
        type: 'info',
        duration: 2200,
      });
      return;
    }

    const removeTplBtn = targetEl.closest('[data-nb-remove-tpl]');
    if (removeTplBtn instanceof HTMLButtonElement) {
      const id = removeTplBtn.getAttribute('data-nb-remove-tpl') || '';
      const tpl = cloudTemplates.find((t) => t.id === id);
      if (!tpl) return;

      const isPerm = Boolean(tpl.canDeletePermanently);
      const ok = await confirmModal({
        title: isPerm ? 'حذف القالب نهائياً' : 'إخفاء القالب من قائمتك',
        icon: isPerm ? 'trash-2' : 'eye-off',
        tone: isPerm ? 'danger' : 'warning',
        message: isPerm
          ? `سيُحذف القالب «${tpl.name}» نهائياً من السحابة لدى الجميع. هل تريد المتابعة؟`
          : `سيتم إخفاء القالب «${tpl.name}» من جهازك وقائمتك فقط، ولن يتأثر لدى صاحبه أو بقية الفريق.`,
        confirmText: isPerm ? 'حذف نهائي' : 'إخفاء من عندي',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;

      try {
        const res = await removeTemplateSmart(tpl);
        if (activeTemplateId === tpl.id) {
          activeTemplateId = '';
          activeTemplateName = '';
        }
        await refreshCloudTemplates();
        showToast(
          res.mode === 'deleted'
            ? 'تم حذف القالب نهائياً بنجاح.'
            : 'تم إخفاء القالب من قائمتك فقط.',
          { type: 'success', duration: 2800 }
        );
      } catch (err) {
        showToast(err?.message || 'تعذّرت إزالة القالب.', { type: 'error' });
      }
      return;
    }

    // 8) إجراءات لوحة الطبقات (تحديد، تحريك، قفل، إخفاء، حذف)
    const lUp = targetEl.closest('[data-nb-layer-up]');
    if (lUp instanceof HTMLButtonElement) {
      moveLayerInStack(lUp.getAttribute('data-nb-layer-up') || '', 'up');
      return;
    }
    const lDown = targetEl.closest('[data-nb-layer-down]');
    if (lDown instanceof HTMLButtonElement) {
      moveLayerInStack(lDown.getAttribute('data-nb-layer-down') || '', 'down');
      return;
    }
    const lLock = targetEl.closest('[data-nb-layer-lock]');
    if (lLock instanceof HTMLButtonElement) {
      const targetLayer = studioScene.layers.find((l) => l.id === lLock.getAttribute('data-nb-layer-lock'));
      if (targetLayer) {
        targetLayer.locked = !targetLayer.locked;
        if (targetLayer.locked && targetLayer.id === selectedLayerId) showNudgePad = false;
        commitStudioChange({ recordHistory: true, updateTray: true });
      }
      return;
    }
    const lVis = targetEl.closest('[data-nb-layer-vis]');
    if (lVis instanceof HTMLButtonElement) {
      const targetLayer = studioScene.layers.find((l) => l.id === lVis.getAttribute('data-nb-layer-vis'));
      if (targetLayer) {
        targetLayer.visible = targetLayer.visible === false;
        commitStudioChange({ recordHistory: true, updateTray: true });
      }
      return;
    }
    const lDel = targetEl.closest('[data-nb-layer-del]');
    if (lDel instanceof HTMLButtonElement) {
      const id = lDel.getAttribute('data-nb-layer-del') || '';
      studioScene.layers = studioScene.layers.filter((l) => l.id !== id);
      if (selectedLayerId === id) {
        selectedLayerId = '';
        showNudgePad = false;
      }
      commitStudioChange({ recordHistory: true, updateTray: true });
      return;
    }
    const lSelect = targetEl.closest('[data-nb-layer-select]');
    if (lSelect instanceof HTMLElement) {
      selectStudioLayer(lSelect.getAttribute('data-nb-layer-select') || '');
      return;
    }

    // 9) خصائص الخلفية والطبقات والأقنعة والإطار الزجاجي والموارد
    const bgModeBtn = targetEl.closest('[data-nb-bg-mode]');
    if (bgModeBtn instanceof HTMLButtonElement) {
      studioScene.background.mode = bgModeBtn.getAttribute('data-nb-bg-mode') || 'gradient';
      commitStudioChange({ recordHistory: true, updateTray: true });
      return;
    }

    const gradBtn = targetEl.closest('[data-nb-grad-preset]');
    if (gradBtn instanceof HTMLButtonElement) {
      const preset = MODERN_GRADIENT_PRESETS.find(
        (g) => g.id === gradBtn.getAttribute('data-nb-grad-preset')
      );
      if (preset) {
        studioScene.background.mode = 'gradient';
        studioScene.background.colorStart = preset.start;
        studioScene.background.colorEnd = preset.end;
        studioScene.background.angle = preset.angle;
        studioScene.background.orbColor = preset.orb || '';
        commitStudioChange({ recordHistory: true, updateTray: true });
      }
      return;
    }

    const ovStyleBtn = targetEl.closest('[data-nb-bg-ovstyle]');
    if (ovStyleBtn instanceof HTMLButtonElement) {
      const style = ovStyleBtn.getAttribute('data-nb-bg-ovstyle') || 'none';
      studioScene.background.overlayStyle = style;
      if (style !== 'none' && Number(studioScene.background.overlayOpacity || 0) === 0) {
        studioScene.background.overlayOpacity = 62;
      }
      commitStudioChange({ recordHistory: true, updateTray: true });
      return;
    }

    const sizeBtn = targetEl.closest('[data-nb-canvas-size]');
    if (sizeBtn instanceof HTMLButtonElement) {
      const [w, h] = (sizeBtn.getAttribute('data-nb-canvas-size') || '1080x1080').split('x').map(Number);
      if (w >= 320 && h >= 320) {
        studioScene.width = w;
        studioScene.height = h;
        commitStudioChange({ recordHistory: true, updateTray: true });
      }
      return;
    }

    const addVecBtn = targetEl.closest('[data-nb-add-vector]');
    if (addVecBtn instanceof HTMLButtonElement) {
      const vecId = addVecBtn.getAttribute('data-nb-add-vector') || '';
      const vecLayer = createVectorLayer(vecId);
      studioScene.layers.push(vecLayer);
      selectedLayerId = vecLayer.id;
      commitStudioChange({ recordHistory: true, updateTray: true });
      return;
    }

    const layerPropBtn = targetEl.closest('[data-nb-layer-prop]');
    if (layerPropBtn instanceof HTMLButtonElement) {
      const layer = getSelectedLayer();
      if (!layer || layer.locked) return;
      const raw = layerPropBtn.getAttribute('data-nb-layer-prop') || '';
      const sep = raw.indexOf(':');
      if (sep > 0) {
        const key = raw.slice(0, sep);
        const val = raw.slice(sep + 1);
        layer[key] = val;
        commitStudioChange({ recordHistory: true, updateTray: true });
      }
      return;
    }

    const layerToggleBtn = targetEl.closest('[data-nb-layer-toggle]');
    if (layerToggleBtn instanceof HTMLButtonElement) {
      const layer = getSelectedLayer();
      if (!layer || layer.locked) return;
      const key = layerToggleBtn.getAttribute('data-nb-layer-toggle');
      if (key === 'bold') {
        layer.fontWeight = layer.fontWeight === '800' ? '500' : '800';
      } else if (key) {
        layer[key] = !layer[key];
      }
      commitStudioChange({ recordHistory: true, updateTray: true });
      return;
    }

    const glassPropBtn = targetEl.closest('[data-nb-glass-prop]');
    if (glassPropBtn instanceof HTMLButtonElement) {
      const layer = getSelectedLayer();
      if (!layer || layer.type !== 'image' || layer.locked) return;
      const raw = glassPropBtn.getAttribute('data-nb-glass-prop') || '';
      const sep = raw.indexOf(':');
      if (sep > 0) {
        const key = raw.slice(0, sep);
        const val = raw.slice(sep + 1);
        layer.glassFrame = layer.glassFrame || { enabled: true };
        layer.glassFrame[key] = val;
        commitStudioChange({ recordHistory: true, updateTray: true });
      }
      return;
    }

    // 10) إجراءات استوديو الخطوة 3 المركزية (تشمل الروابط والشعارات السحابية)
    const stActBtn = targetEl.closest('[data-nb-studio-act]');
    if (stActBtn instanceof HTMLButtonElement) {
      const act = stActBtn.getAttribute('data-nb-studio-act');

      if (act === 'undo') {
        const prev = studioHistory.undo();
        if (prev) {
          studioScene = normalizeStudioScene(prev);
          if (!studioScene.layers.some((l) => l.id === selectedLayerId)) selectedLayerId = '';
          commitStudioChange({ recordHistory: false, updateTray: true });
        }
        return;
      }

      if (act === 'redo') {
        const next = studioHistory.redo();
        if (next) {
          studioScene = normalizeStudioScene(next);
          if (!studioScene.layers.some((l) => l.id === selectedLayerId)) selectedLayerId = '';
          commitStudioChange({ recordHistory: false, updateTray: true });
        }
        return;
      }

      if (act === 'apply-cover') {
        await handleExportStudioToCover(stActBtn, { silent: false });
        return;
      }

      if (act === 'publish-template') {
        await handlePublishTemplateFlow(stActBtn);
        return;
      }

      if (act === 'new-blank-canvas') {
        studioScene = createEmptyStudioScene({
          width: 1080,
          height: 1080,
          watermark: createDefaultWatermark(studioScene.watermark),
        });
        selectedLayerId = '';
        activeTemplateId = '';
        activeTemplateName = '';
        showNudgePad = false;
        commitStudioChange({ recordHistory: true, updateTray: true });
        showToast('تم إنشاء مساحة تصميم فارغة.', { type: 'info', duration: 2200 });
        return;
      }

      if (act === 'restore-hidden-tpls') {
        restoreUserHiddenTemplates();
        await refreshCloudTemplates();
        showToast('تمت استعادة القوالب المخفية في قائمتك.', { type: 'success', duration: 2400 });
        return;
      }

      if (act === 'pick-bg-url') {
        await handleStudioImageUrlFlow('bg');
        return;
      }

      if (act === 'add-overlay-url') {
        await handleStudioImageUrlFlow('overlay');
        return;
      }

      if (act === 'import-template-url') {
        await handleStudioImageUrlFlow('template-image');
        return;
      }

      if (act === 'cover-direct-url') {
        await handleStudioImageUrlFlow('cover-direct');
        return;
      }

      if (act === 'fit-bg-size') {
        await fitCanvasToBackgroundImage();
        return;
      }

      if (act === 'toggle-watermark') {
        const wm = createDefaultWatermark(studioScene.watermark);
        if (!wm.enabled && !wm.logoUrl) {
          if (cloudLogos.length === 1) {
            applyCloudLogoToWatermark(cloudLogos[0], { enable: true });
          } else {
            await openCloudLogoPickerFlow();
          }
          return;
        }
        studioScene.watermark = createDefaultWatermark({
          ...wm,
          enabled: !wm.enabled,
        });
        persistWatermarkPreference();
        commitStudioChange({ recordHistory: true, updateTray: true });
        return;
      }

      if (act === 'pick-cloud-logo') {
        await openCloudLogoPickerFlow();
        return;
      }

      if (act === 'manage-cloud-logos') {
        await openCloudLogosManagerFlow();
        return;
      }

      if (act === 'add-text') {
        await addNewTextLayerFlow('');
        return;
      }

      if (act === 'add-title-text') {
        await addNewTextLayerFlow(form.title);
        return;
      }

      if (act === 'edit-text') {
        await editSelectedTextLayerFlow();
        return;
      }

      if (act === 'pick-font') {
        const layer = getSelectedLayer();
        if (!layer || layer.type !== 'text' || layer.locked) return;
        const fonts = getAvailableTemplateFonts();
        const picked = await openGlassPickerSheet({
          title: 'اختر الخط العربي (يُحفظ تلقائياً)',
          icon: 'case-sensitive',
          selectedValue: layer.fontFamily,
          searchable: fonts.length > 5,
          searchPlaceholder: 'ابحث باسم الخط...',
          options: fonts.map((f) => ({
            value: f.id,
            label: f.label,
            sub: f.isCustom ? 'خط مرفوع في الاستوديو' : 'خط النظام المعتمد',
            badge: f.isCustom ? 'مخصّص' : '',
            previewFont: f.family,
          })),
        });
        if (picked && !disposed) {
          layer.fontFamily = picked;
          setPreferredStudioFont(picked);
          await ensureStudioFontReady(picked);
          commitStudioChange({ recordHistory: true, updateTray: true });
        }
        return;
      }

      if (
        act === 'add-overlay-image' ||
        act === 'pick-bg-photo' ||
        act === 'import-template-image' ||
        act === 'upload-cover-direct'
      ) {
        filePickMode =
          act === 'pick-bg-photo'
            ? 'bg'
            : act === 'import-template-image'
            ? 'template-image'
            : act === 'upload-cover-direct'
            ? 'cover-direct'
            : 'overlay';
        const inp = container.querySelector('#nb-studio-file');
        if (inp instanceof HTMLInputElement) inp.click();
        return;
      }

      if (act === 'clear-bg-photo') {
        studioScene.background.imageUrl = '';
        commitStudioChange({ recordHistory: true, updateTray: true });
        return;
      }

      if (act === 'toggle-glass-frame') {
        const layer = getSelectedLayer();
        if (!layer || layer.type !== 'image' || layer.locked) return;
        layer.glassFrame = layer.glassFrame || {
          enabled: false,
          padding: 16,
          tint: 'frost',
          opacity: 82,
          blur: 14,
          borderWidth: 2,
        };
        layer.glassFrame.enabled = !layer.glassFrame.enabled;
        commitStudioChange({ recordHistory: true, updateTray: true });
        return;
      }

      if (act === 'toggle-lock-selected') {
        const layer = getSelectedLayer();
        if (!layer) return;
        layer.locked = !layer.locked;
        if (layer.locked) showNudgePad = false;
        commitStudioChange({ recordHistory: true, updateTray: true });
        return;
      }

      if (act === 'center-selected') {
        const layer = getSelectedLayer();
        if (!layer || layer.locked) return;
        layer.x = 50;
        layer.y = 50;
        commitStudioChange({ recordHistory: true, updateTray: false, updateHud: false });
        return;
      }

      if (act === 'toggle-nudge') {
        showNudgePad = !showNudgePad;
        renderStudioStageOverlaysUI();
        return;
      }

      if (act === 'duplicate-selected') {
        const layer = getSelectedLayer();
        if (!layer || layer.locked) return;
        const copy = JSON.parse(JSON.stringify(layer));
        copy.id = `${layer.type.slice(0, 3)}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        copy.x = Math.min(92, Number(copy.x || 50) + 4);
        copy.y = Math.min(92, Number(copy.y || 50) + 4);
        copy.name = `${copy.name || 'طبقة'} (نسخة)`;
        studioScene.layers.push(copy);
        selectedLayerId = copy.id;
        commitStudioChange({ recordHistory: true, updateTray: true });
        return;
      }

      if (act === 'delete-selected') {
        if (!selectedLayerId) return;
        studioScene.layers = studioScene.layers.filter((l) => l.id !== selectedLayerId);
        selectedLayerId = '';
        showNudgePad = false;
        commitStudioChange({ recordHistory: true, updateTray: true });
        return;
      }
    }

    // 11) رقائق المصادر وحذف الوسوم ومفاتيح التبديل في الخطوة 2
    const sourceChip = targetEl.closest('[data-nb-source-chip]');
    if (sourceChip instanceof HTMLButtonElement) {
      const val = sourceChip.getAttribute('data-nb-source-chip') || '';
      form.sourceLabel = val;
      const inp = container.querySelector('#nb-source');
      if (inp instanceof HTMLInputElement) inp.value = val;
      container.querySelectorAll('[data-nb-source-chip]').forEach((el) => {
        el.classList.toggle('is-active', el.getAttribute('data-nb-source-chip') === val);
      });
      scheduleLocalAutosave();
      return;
    }

    const remTagBtn = targetEl.closest('[data-nb-remove-tag]');
    if (remTagBtn instanceof HTMLButtonElement) {
      const idx = Number.parseInt(remTagBtn.getAttribute('data-nb-remove-tag') || '-1', 10);
      if (idx >= 0 && idx < form.tags.length) {
        form.tags.splice(idx, 1);
        renderTagsUI();
        scheduleLocalAutosave();
      }
      return;
    }

    const switchBtn = targetEl.closest('[data-nb-switch]');
    if (switchBtn instanceof HTMLButtonElement) {
      const kind = switchBtn.getAttribute('data-nb-switch');

      if (kind === 'author-visibility') {
        const currentlyPersonal = form.authorVisibility === AUTHOR_VISIBILITY.PERSONAL;
        if (!currentlyPersonal) {
          const confirmed = await confirmAuthorNameReveal(displayName, 'هذا المنشور');
          if (!confirmed || disposed) return;
          form.authorVisibility = AUTHOR_VISIBILITY.PERSONAL;
        } else {
          form.authorVisibility = AUTHOR_VISIBILITY.INSTITUTION;
        }
        const nowPersonal = form.authorVisibility === AUTHOR_VISIBILITY.PERSONAL;
        switchBtn.setAttribute('aria-checked', nowPersonal ? 'true' : 'false');
        const row = container.querySelector('[data-nb-author-row]');
        const desc = container.querySelector('[data-nb-author-desc]');
        if (row) row.classList.toggle('is-highlighted', nowPersonal);
        if (desc) {
          desc.textContent = nowPersonal
            ? `سيُنشر باسمك الشخصي: ${displayName}`
            : `الافتراضي النشط: يُنشر باسم «${ORG_INFO.defaultAuthorName}»`;
        }
        scheduleLocalAutosave();
        return;
      }

      if (kind === 'breaking') {
        form.isBreaking = !form.isBreaking;
        switchBtn.setAttribute('aria-checked', form.isBreaking ? 'true' : 'false');
        const row = container.querySelector('[data-nb-breaking-row]');
        if (row) row.classList.toggle('is-highlighted', form.isBreaking);
        scheduleLocalAutosave();
        return;
      }
    }

    // 12) الإجراءات العامة للدفتر + لوحة إدارة الأقسام والفروع المستقلة
    const actionBtn = targetEl.closest('[data-nb-action]');
    if (actionBtn instanceof HTMLButtonElement) {
      const action = actionBtn.getAttribute('data-nb-action');

      if (action === 'manage-sections') {
        if (!canManageSections) return;
        const saved = await openSectionsManagerSheet({
          initialSections: getLiveSections(),
          canDelete: canDeleteSections,
        });
        if (saved && !disposed) {
          ensureValidOptionalClassification();
          renderStep2PickersUI();
          scheduleLocalAutosave();
        }
        return;
      }

      if (action === 'exit-notebook') {
        await goBack('dashboard');
        return;
      }

      if (action === 'toggle-read-mode') {
        if (!readPreviewMode) {
          const ed = container.querySelector('#nb-paper-editor');
          if (ed) {
            form.richBodyHtml = sanitizeRichEditorHtml(ed.innerHTML);
            form.body = editorDomToMarkdown(ed);
          }
        }
        readPreviewMode = !readPreviewMode;
        activePopoverName = '';
        renderCurrentStep();
        return;
      }

      if (action === 'quick-save-draft') {
        await handleSubmitPost(POST_STATUSES.DRAFT, actionBtn);
        return;
      }

      if (action === 'add-tag') {
        handleTagAdd();
        return;
      }

      if (action === 'open-calendar') {
        const picked = await openSmartCalendar({
          title: 'جدولة موعد النشر',
          value: form.scheduledForIso || null,
          minDate: new Date(Date.now() + 2 * 60 * 1000),
          includeTime: true,
          allowClear: true,
        });
        if (disposed || picked === undefined) return;
        form.scheduledForIso = picked ? picked.toISOString() : '';
        renderScheduleButtonUI();
        scheduleLocalAutosave();
        showToast(
          picked
            ? `تم ضبط موعد النشر: ${formatSmartDateTimeAr(picked)}`
            : 'تم إلغاء الجدولة والعودة للنشر الفوري.',
          { type: 'info', duration: 3200 }
        );
        return;
      }

      if (action === 'new-blank') {
        if (hasAnyContent(form) || hasStudioDesignContent()) {
          const ok = await confirmModal({
            title: 'بدء منشور جديد فارغ',
            icon: 'file-plus-2',
            tone: 'warning',
            message: 'سيتم تفريغ الدفتر والتصميم الحالي وحذف المسودة المحلية على هذا الجهاز. هل تريد المتابعة؟',
            confirmText: 'البدء من جديد',
            cancelText: 'إلغاء',
          });
          if (!ok || disposed) return;
        }

        removeLocalDraft(localDraftKey);
        Object.assign(form, createEmptyFormState());
        ensureValidOptionalClassification();
        localDraftKey = getLocalDraftKey(currentUid, '');
        studioScene = createEmptyStudioScene({
          width: 1080,
          height: 1080,
          watermark: loadSavedWatermarkPref(currentUid),
        });
        studioHistory.reset(studioScene);
        selectedLayerId = '';
        activeTemplateId = '';
        activeTemplateName = '';
        studioDirtySinceCoverSync = false;
        showNudgePad = false;
        currentStep = 1;
        readPreviewMode = false;
        isDirty = false;
        markUnsavedChanges(false);
        saveStateTone = 'idle';
        saveStateLabel = 'دفتر جديد';
        renderCurrentStep();
        showToast('تم فتح دفتر جديد فارغ.', { type: 'info' });
      }
      return;
    }

    // 13) النقر داخل الورقة البيضاء يعيد إظهار شريط الأدوات إذا كان مطوياً للتركيز
    if (
      currentStep === 1 &&
      dockCollapsedForTyping &&
      targetEl.closest('.nb-paper-wrap')
    ) {
      dockCollapsedForTyping = false;
      continuousKeystrokes = 0;
      updateAdaptiveDock({ collapsed: false });
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('keydown', onKeydown);
  container.addEventListener('keyup', onKeyupOrPointerUp);
  container.addEventListener('pointerup', onKeyupOrPointerUp);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    document.body.classList.remove('hp-notebook-studio-lock');
    if (autosaveTimer) window.clearTimeout(autosaveTimer);
    if (canvasRenderRaf) window.cancelAnimationFrame(canvasRenderRaf);
    for (const url of objectUrlsToRevoke) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // تجاهل
      }
    }
    objectUrlsToRevoke.clear();
    clearAdaptiveDock(DOCK_ID);
    setFullscreenMode(false);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('keydown', onKeydown);
    container.removeEventListener('keyup', onKeyupOrPointerUp);
    container.removeEventListener('pointerup', onKeyupOrPointerUp);
    container.removeEventListener('click', onClick);
  };
}

export default renderNotebookView;

// === END OF js/views/notebook/notebook.js ===
