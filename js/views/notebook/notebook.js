// =============================================================================
// استوديو النشر السريع «الدفتر الأبيض» — استوديو حجرية برس (Hujariya Press)
// 3 خطوات مبسطة: (1) دفتر أبيض بملء الشاشة بأدوات تنسيق كاملة + شريط سفلي متكيّف
// (2) تفاصيل مختصرة + تقويم عربي ذكي + سرية الكاتب (بلا إعلانات للمحررين)
// (3) صورة وقوالب مربعة ببحث ذكي + محرر مونتاج حي + تحميل ومشاركة ونشر فوري
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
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
import { goBack, navigateTo, setFullscreenMode } from '../../core/router.js';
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
  BUILTIN_TEMPLATES,
  buildDefaultEditorStateForTemplate,
  downloadCanvasImage,
  getAvailableTemplateFonts,
  listStudioTemplates,
  renderTemplateToCanvas,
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

const DOCK_ID = 'notebook';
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
const TEMPLATE_ACCENT_SWATCHES = Object.freeze([
  '#e11d48',
  '#f43f5e',
  '#0f766e',
  '#1d4ed8',
  '#b45309',
  '#1e161d',
]);
const TEMPLATE_TEXT_SWATCHES = Object.freeze([
  '#ffffff',
  '#1e161d',
  '#ffe4e6',
  '#fef08a',
]);

// =============================================================================
// 1. تحميل تنسيقات الدفتر وإدارة المسودة المحلية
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

function createEmptyFormState(sections) {
  const firstSection = sections[0] || DEFAULT_SECTIONS[0];
  return {
    postId: '',
    status: POST_STATUSES.DRAFT,
    title: '',
    lead: '',
    body: '',
    richBodyHtml: '',
    editorFontSize: 17,
    sectionId: firstSection?.id || 'local',
    subcategory: firstSection?.subcategories?.[0] || '',
    governorateId: 'taiz',
    sourceLabel: '',
    tags: [],
    coverImageUrl: '',
    coverImageKey: '',
    coverImageSha256: '',
    coverImageCaption: '',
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

/**
 * تحويل محتوى الورقة البيضاء (DOM) إلى نص منسّق متوافق تماماً مع posts-service.js.
 */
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

    if (tag === 'UL' || tag === 'OL') {
      const items = Array.from(node.querySelectorAll(':scope > li'));
      items.forEach((li) => {
        const txt = Array.from(li.childNodes).map(serializeInlineNodeToMd).join('').trim();
        if (txt) blocks.push(`- ${txt}`);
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

/**
 * تنقية HTML الغني المحفوظ محلياً لمنع أي وسوم خطرة عند استعادة المسودة.
 */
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

/**
 * تحويل متن المادة المخزّن إلى HTML جاهز داخل المحرر الغني.
 */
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
// 3. نقطة الدخول الرئيسية لاستوديو النشر السريع «الدفتر الأبيض»
// =============================================================================

export async function renderNotebookView(container, params = {}) {
  if (!container) return () => {};
  ensureNotebookStylesheet();
  setFullscreenMode(true);

  let disposed = false;
  let currentStep = 1; // 1: الكتابة | 2: التفاصيل | 3: الصورة والقوالب والنشر
  let readPreviewMode = false;
  let activePopoverName = ''; // '' | 'aa' | 'size' | 'color' | 'insert'
  let dockCollapsedForTyping = false;
  let continuousKeystrokes = 0;

  let autosaveTimer = null;
  let canvasRenderRaf = 0;
  let savedSelectionRange = null;

  let isUploadingCover = false;
  let isUploadingInline = false;
  let isSubmittingPost = false;
  let isExportingTemplate = false;
  let isDirty = false;
  let saveStateLabel = 'مسودة جديدة';
  let saveStateTone = 'idle'; // idle | dirty | saved | saving

  // حالة الخطوة 3 (الصورة والقوالب بالبحث الذكي ومحرّر المونتاج)
  let mediaMode = 'template'; // 'template' | 'upload'
  let allTemplates = BUILTIN_TEMPLATES.map((t) => ({ ...t }));
  let templateSearchIndex = createSmartSearchIndex(allTemplates, {
    fields: [
      { key: 'name', weight: 3.6 },
      { key: 'category', weight: 2.6 },
      { key: 'tags', weight: 2.5 },
      { key: 'description', weight: 1.2 },
    ],
    pinnedKey: 'isPinned',
  });
  let templateQuery = '';
  let selectedTemplateId = allTemplates[0]?.id || '';
  let templateStudioTab = 'text'; // 'text' | 'style' | 'photo'
  let templateEditorState = buildDefaultEditorStateForTemplate(allTemplates[0]);
  let templatePhotoSrc = '';
  let templatePhotoObjectUrl = '';
  let templateDirtySinceLastUpload = false;

  const state = getState();
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  const currentUid = user.uid || staff.uid || '';
  const sections =
    Array.isArray(state.settings?.sections) && state.settings.sections.length > 0
      ? state.settings.sections
      : DEFAULT_SECTIONS;
  const suggestedSources =
    Array.isArray(state.settings?.suggestedSources) && state.settings.suggestedSources.length > 0
      ? state.settings.suggestedSources
      : DEFAULT_SUGGESTED_SOURCES;

  const canPublishDirect = canCurrentUserPublishDirectly(state);
  const forceReview = isForceReviewActive(state);
  const allowBreaking = isAdmin(state) || hasPermission('canManageBreaking', state);
  const displayName = staff.displayName || user.displayName || ORG_INFO.defaultAuthorName;

  const targetPostId = String(params?.postId || params?.id || '').trim();
  const form = createEmptyFormState(sections);

  // ---------------------------------------------------------------------------
  // تحميل القوالب السحابية بالتوازي بصمت دون تعطيل فتح الدفتر الأبيض
  // ---------------------------------------------------------------------------
  listStudioTemplates()
    .then((loaded) => {
      if (disposed || !Array.isArray(loaded) || loaded.length === 0) return;
      allTemplates = loaded;
      templateSearchIndex.updateItems(allTemplates);
      if (!allTemplates.some((t) => t.id === selectedTemplateId)) {
        selectedTemplateId = allTemplates[0].id;
      }
      if (currentStep === 3 && mediaMode === 'template') {
        renderTemplateRailUI();
      }
    })
    .catch(() => {});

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
        form.sectionId = existing.sectionId || form.sectionId;
        form.subcategory = existing.subcategory || '';
        form.governorateId = existing.governorateId || 'taiz';
        form.sourceLabel = existing.sourceLabel || '';
        form.tags = normalizeTags(existing.tags);
        form.coverImageUrl = existing.coverImageUrl || '';
        form.coverImageKey = existing.coverImageKey || '';
        form.coverImageSha256 = existing.coverImageSha256 || '';
        form.coverImageCaption = existing.coverImageCaption || '';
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
          mediaMode = 'upload';
          templatePhotoSrc = form.coverImageUrl;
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
      templatePhotoSrc = form.coverImageUrl;
      mediaMode = 'upload';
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
      sectionId: recoveredDraft.sectionId || form.sectionId,
      subcategory: recoveredDraft.subcategory || form.subcategory,
      governorateId: recoveredDraft.governorateId || form.governorateId,
      sourceLabel: recoveredDraft.sourceLabel || form.sourceLabel,
      tags: normalizeTags(recoveredDraft.tags || form.tags),
      coverImageUrl: recoveredDraft.coverImageUrl || form.coverImageUrl,
      coverImageKey: recoveredDraft.coverImageKey || form.coverImageKey,
      coverImageSha256: recoveredDraft.coverImageSha256 || form.coverImageSha256,
      coverImageCaption: recoveredDraft.coverImageCaption || form.coverImageCaption,
      authorVisibility:
        recoveredDraft.authorVisibility === AUTHOR_VISIBILITY.PERSONAL
          ? AUTHOR_VISIBILITY.PERSONAL
          : AUTHOR_VISIBILITY.INSTITUTION,
      isBreaking: Boolean(recoveredDraft.isBreaking),
      scheduledForIso: recoveredDraft.scheduledForIso || form.scheduledForIso,
      reviewNote: recoveredDraft.reviewNote || form.reviewNote,
    });
    if (form.coverImageUrl && !templatePhotoSrc) {
      templatePhotoSrc = form.coverImageUrl;
    }
    isDirty = true;
    markUnsavedChanges(true);
    saveStateLabel = recoveredAt ? `مسودة محلية (${recoveredAt})` : 'مسودة محلية مستعادة';
    saveStateTone = 'dirty';
  }

  // تهيئة نص القالب الافتراضي بالعنوان والمصدر إن وُجدا
  templateEditorState = buildDefaultEditorStateForTemplate(allTemplates[0], {
    title: form.title,
    source: form.sourceLabel || ORG_INFO.defaultAuthorName,
  });

  // ===========================================================================
  // 4. الحفظ التلقائي وتحديث المؤشرات المصغّرة
  // ===========================================================================

  const getSelectedTemplate = () =>
    allTemplates.find((t) => t.id === selectedTemplateId) || allTemplates[0] || BUILTIN_TEMPLATES[0];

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
    isDirty = hasAnyContent(form);
    markUnsavedChanges(
      isDirty,
      'مسودتك محفوظة محلياً على جهازك. هل تريد مغادرة الدفتر الآن؟'
    );

    saveStateTone = isDirty ? 'dirty' : 'idle';
    saveStateLabel = isDirty ? 'جارٍ الحفظ محلياً...' : 'دفتر جديد';
    updateMicroMetaUI();

    if (autosaveTimer) window.clearTimeout(autosaveTimer);
    if (!isDirty) {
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
  // 5. أدوات المحرر الغني (أسلوب Samsung Notes / Word) فوق الشريط السفلي المتكيّف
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
          if (cmd === 'close') {
            togglePopover('');
          } else if (cmd) {
            execEditorCmd(cmd);
          } else if (blk) {
            execEditorCmd('formatBlock', blk);
          }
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
                >
                  ${sz}
                </button>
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
            <button type="button" class="nb-pop-btn" data-pop-ins="image">${iconHtml('image-plus', 'hp-icon hp-icon-sm')}<span>صورة داخلية</span></button>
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

  // ===========================================================================
  // 6. برمجة الشريط السفلي المتكيّف وفق الخطوة الحالية (1 أو 2 أو 3)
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
          {
            id: 'checklist',
            icon: 'check-square',
            title: 'قائمة مهام',
            iconOnly: true,
            preserveFocus: true,
          },
          {
            id: 'ul',
            icon: 'list',
            title: 'قائمة نقطية',
            iconOnly: true,
            preserveFocus: true,
          },
          {
            id: 'ol',
            icon: 'list-ordered',
            title: 'قائمة مرقمة',
            iconOnly: true,
            preserveFocus: true,
          },
          {
            id: 'quote',
            icon: 'quote',
            title: 'اقتباس صحفي',
            iconOnly: true,
            preserveFocus: true,
          },
          {
            id: 'pop-insert',
            icon: 'image-plus',
            title: 'إدراج صورة أو رابط أو فاصل',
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
          } else if (actionId === 'undo') {
            execEditorCmd('undo');
          } else if (actionId === 'redo') {
            execEditorCmd('redo');
          } else if (actionId === 'pop-aa') {
            togglePopover('aa');
          } else if (actionId === 'pop-size') {
            togglePopover('size');
          } else if (actionId === 'pop-color') {
            togglePopover('color');
          } else if (actionId === 'pop-insert') {
            togglePopover('insert');
          } else if (actionId === 'checklist') {
            insertChecklistItem();
          } else if (actionId === 'ul') {
            execEditorCmd('insertUnorderedList');
          } else if (actionId === 'ol') {
            execEditorCmd('insertOrderedList');
          } else if (actionId === 'quote') {
            execEditorCmd('formatBlock', 'BLOCKQUOTE');
          } else if (actionId === 'next-step') {
            goToStep(2);
          }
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
          {
            id: 'prev-step',
            label: 'السابق',
            icon: 'arrow-right',
            variant: 'ghost',
          },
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
          {
            id: 'next-step',
            label: 'التالي: الصورة',
            icon: 'arrow-left',
            variant: 'primary',
          },
        ],
        onAction: async (actionId, btn) => {
          if (actionId === 'prev-step') goToStep(1);
          else if (actionId === 'next-step') goToStep(3);
          else if (actionId === 'save-draft') await handleSubmitPost(POST_STATUSES.DRAFT, btn);
        },
      });
      return;
    }

    // الخطوة 3: الصورة والقوالب والنشر النهائي
    activePopoverName = '';
    const pubMeta = getPrimaryPublishMeta();
    setAdaptiveDock({
      id: DOCK_ID,
      layout: 'actions',
      crimsonTint: true,
      pinnedStart: [
        {
          id: 'prev-step',
          label: 'السابق',
          icon: 'arrow-right',
          variant: 'ghost',
        },
      ],
      items: [
        {
          id: 'save-draft',
          icon: 'save',
          title: 'حفظ كمسودة',
          iconOnly: true,
          variant: 'soft',
          disabled: isSubmittingPost,
        },
      ],
      pinnedEnd: [
        {
          id: 'publish-final',
          label: isSubmittingPost ? 'جارٍ التنفيذ...' : pubMeta.label,
          icon: pubMeta.icon,
          variant: 'primary',
          disabled: isSubmittingPost || isUploadingCover || isExportingTemplate,
        },
      ],
      onAction: async (actionId, btn) => {
        if (actionId === 'prev-step') goToStep(2);
        else if (actionId === 'save-draft') await handleSubmitPost(POST_STATUSES.DRAFT, btn);
        else if (actionId === 'publish-final') await handleSubmitPost(pubMeta.status, btn);
      },
    });
  };

  // ===========================================================================
  // 7. التنقل السلس بين الخطوات الثلاث
  // ===========================================================================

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

    // تعبئة عنوان القالب تلقائياً بعنوان الخبر عند الانتقال للخطوة 3 إذا لم يُخصّص بعد
    if (safeStep === 3) {
      if (!templateEditorState.headlineText && form.title.trim()) {
        templateEditorState.headlineText = form.title.trim();
      }
      if (
        form.sourceLabel.trim() &&
        (!templateEditorState.subtitleText ||
          templateEditorState.subtitleText === ORG_INFO.defaultAuthorName)
      ) {
        templateEditorState.subtitleText = form.sourceLabel.trim();
      }
    }

    currentStep = safeStep;
    dockCollapsedForTyping = false;
    window.scrollTo(0, 0);
    renderCurrentStep();
  };

  // ===========================================================================
  // 8. عمليات الرفع إلى R2، رسم القالب الحي، التحميل، والمشاركة
  // ===========================================================================

  const scheduleCanvasRedraw = () => {
    if (currentStep !== 3 || mediaMode !== 'template') return;
    if (canvasRenderRaf) window.cancelAnimationFrame(canvasRenderRaf);

    canvasRenderRaf = window.requestAnimationFrame(async () => {
      canvasRenderRaf = 0;
      if (disposed) return;
      const canvas = container.querySelector('#nb-tpl-canvas');
      if (!(canvas instanceof HTMLCanvasElement)) return;
      await renderTemplateToCanvas(
        canvas,
        getSelectedTemplate(),
        templateEditorState,
        templatePhotoSrc
      );
    });
  };

  const applyTemplateSelection = (tplId) => {
    const found = allTemplates.find((t) => t.id === tplId);
    if (!found) return;
    selectedTemplateId = found.id;
    const prevHeadline = templateEditorState.headlineText || form.title.trim();
    const prevSubtitle = form.sourceLabel.trim() || found.subtitle?.defaultText || ORG_INFO.defaultAuthorName;
    templateEditorState = buildDefaultEditorStateForTemplate(found, {
      title: prevHeadline,
      source: prevSubtitle,
    });
    templateDirtySinceLastUpload = true;
    renderTemplateRailUI();
    renderTemplateControlsUI();
    scheduleCanvasRedraw();
  };

  const handleExportTemplateToPost = async (triggerBtn = null, { silent = false } = {}) => {
    const canvas = container.querySelector('#nb-tpl-canvas');
    if (!(canvas instanceof HTMLCanvasElement)) return false;

    isExportingTemplate = true;
    if (triggerBtn instanceof HTMLButtonElement) {
      setButtonBusy(triggerBtn, true, 'جارٍ الرفع...');
    }
    syncAdaptiveDockForStep();

    try {
      await renderTemplateToCanvas(
        canvas,
        getSelectedTemplate(),
        templateEditorState,
        templatePhotoSrc
      );

      const uploaded = await uploadCanvasImage(canvas, {
        folder: 'posts/covers',
        fileName: `${getSelectedTemplate().id || 'card'}.webp`,
        quality: 0.9,
      });

      if (disposed) return false;

      form.coverImageUrl = uploaded.url;
      form.coverImageKey = uploaded.key;
      form.coverImageSha256 = uploaded.sha256;
      form.coverImageMetaText = `تصميم «${getSelectedTemplate().name}» • ${formatBytesAr(
        uploaded.size
      )}`;
      templateDirtySinceLastUpload = false;
      scheduleLocalAutosave();

      if (!silent) {
        showToast('تم اعتماد صورة القالب وربطها بالخبر بنجاح.', { type: 'success' });
      }
      renderCoverReadyNoticeUI();
      return true;
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع صورة القالب.', { type: 'error', duration: 5500 });
      }
      return false;
    } finally {
      isExportingTemplate = false;
      if (!disposed) {
        if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, false);
        syncAdaptiveDockForStep();
      }
    }
  };

  const handleCoverUploadFile = async (file) => {
    if (!file || isUploadingCover) return;
    isUploadingCover = true;
    renderDirectUploadAreaUI('جارٍ ضغط الصورة إلى WebP ورفعها...');
    syncAdaptiveDockForStep();

    try {
      const uploaded = await uploadImageSmart(file, {
        folder: 'posts/covers',
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.84,
        onStage: (_st, label) => {
          if (!disposed) renderDirectUploadAreaUI(label);
        },
      });

      if (disposed) return;

      form.coverImageUrl = uploaded.url;
      form.coverImageKey = uploaded.key;
      form.coverImageSha256 = uploaded.sha256;
      templatePhotoSrc = uploaded.url;
      templateDirtySinceLastUpload = false;

      const dims = uploaded.width && uploaded.height ? `${uploaded.width}×${uploaded.height}` : '';
      const sz = uploaded.size ? formatBytesAr(uploaded.size) : '';
      form.coverImageMetaText = [dims, sz, uploaded.deduplicated ? 'دون تكرار' : 'WebP']
        .filter(Boolean)
        .join(' • ');

      showToast(
        uploaded.deduplicated
          ? 'تم ربط الصورة من المخزن فوراً دون استهلاك مساحة إضافية.'
          : 'تم ضغط الصورة ورفعها بنجاح.',
        { type: 'success' }
      );
      scheduleLocalAutosave();
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع الصورة.', { type: 'error', duration: 5500 });
      }
    } finally {
      isUploadingCover = false;
      if (!disposed) {
        renderDirectUploadAreaUI();
        syncAdaptiveDockForStep();
      }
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
    if (isUploadingCover || isUploadingInline || isExportingTemplate) {
      showToast('انتظر لحظة حتى يكتمل تجهيز الصورة أولاً.', { type: 'warning' });
      return;
    }

    // مزامنة نص الدفتر إذا كان الصحفي لا يزال في الخطوة 1
    if (currentStep === 1) {
      const ed = container.querySelector('#nb-paper-editor');
      if (ed) {
        form.richBodyHtml = sanitizeRichEditorHtml(ed.innerHTML);
        form.body = editorDomToMarkdown(ed);
      }
    }

    // إذا كان الصحفي في وضع القوالب بالخطوة 3 وعدّل تصميماً ولم يضغط "اعتماد" بعد، نرفعه تلقائياً عند النشر
    const needsAutoExportTemplate =
      requestedStatus !== POST_STATUSES.DRAFT &&
      currentStep === 3 &&
      mediaMode === 'template' &&
      (templateDirtySinceLastUpload || !form.coverImageUrl) &&
      Boolean(templateEditorState.headlineText.trim() || templatePhotoSrc);

    if (needsAutoExportTemplate) {
      const exported = await handleExportTemplateToPost(null, { silent: true });
      if (!exported && !form.coverImageUrl) {
        showToast('تعذّر تصدير صورة القالب؛ يمكنك إعادة المحاولة أو الحفظ كمسودة.', {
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
          authorVisibility: form.authorVisibility,
          isBreaking: form.isBreaking,
          // الإعلانات والرعاية محصورة بلوحة الإدارة العليا فقط ولا تُدار من الدفتر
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
        showToast(
          `تمت جدولة الخبر ليُنشر في: ${formatSmartDateTimeAr(form.scheduledForIso)}`,
          { type: 'success', duration: 5000 }
        );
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

  // ===========================================================================
  // 9. دوال رسم الأجزاء التفاعلية داخل الخطوات 2 و 3
  // ===========================================================================

  const renderSubcategoriesOptions = () => {
    const subSelect = container.querySelector('#nb-subcategory');
    if (!(subSelect instanceof HTMLSelectElement)) return;
    const activeSec = sections.find((s) => s.id === form.sectionId) || sections[0];
    const subs = Array.isArray(activeSec?.subcategories) ? activeSec.subcategories : [];

    if (subs.length === 0) {
      form.subcategory = '';
      subSelect.innerHTML = '<option value="">عام</option>';
      return;
    }

    if (!subs.includes(form.subcategory)) {
      form.subcategory = subs[0];
    }

    subSelect.innerHTML = subs
      .map(
        (sub) =>
          `<option value="${escapeAttr(sub)}" ${sub === form.subcategory ? 'selected' : ''}>${escapeHtml(
            sub
          )}</option>`
      )
      .join('');
  };

  const renderTagsUI = () => {
    const wrap = container.querySelector('[data-nb-tags-list]');
    if (!wrap) return;
    if (form.tags.length === 0) {
      wrap.innerHTML =
        '<span style="font-size:0.75rem;color:var(--hp-ink-muted);">لا توجد وسوم مضافة بعد.</span>';
      return;
    }
    wrap.innerHTML = form.tags
      .map(
        (tag, idx) => `
          <span class="nb-tag-pill">
            <span>#${escapeHtml(tag)}</span>
            <button type="button" class="nb-tag-remove" data-nb-remove-tag="${idx}" aria-label="حذف الوسم ${escapeAttr(
          tag
        )}">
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
        : 'النشر الفوري (أو اضغط للجدولة بالتقويم الذكي)';
    }
    if (subEl) {
      subEl.textContent = hasSched
        ? 'اضغط لتعديل الموعد أو إزالة الجدولة'
        : 'اختصارات ذكية وتحديد دقيق لليوم والساعة';
    }
  };

  const renderTemplateRailUI = () => {
    const rail = container.querySelector('[data-nb-tpl-rail]');
    if (!rail) return;

    const results = templateSearchIndex.search(templateQuery);
    if (results.length === 0) {
      rail.innerHTML = `
        <div style="width:100%;padding:18px 12px;text-align:center;color:var(--hp-ink-muted);font-size:0.84rem;">
          لا توجد قوالب مطابقة لعبارة «${escapeHtml(templateQuery)}». جرّب كلمة أخرى مثل «عاجل» أو «تصريح».
        </div>
      `;
      return;
    }

    rail.innerHTML = results
      .map((tpl) => {
        const isSelected = tpl.id === selectedTemplateId;
        const gradA = tpl.thumbGradient?.[0] || tpl.theme?.accent || '#e11d48';
        const gradB = tpl.thumbGradient?.[1] || tpl.theme?.backgroundEnd || '#881337';
        const isPinned = Boolean(tpl.adminPinned || tpl.userPinned || tpl.isPinned);

        return `
          <button
            type="button"
            class="nb-tpl-card ${isSelected ? 'is-selected' : ''}"
            data-nb-select-tpl="${escapeAttr(tpl.id)}"
            aria-pressed="${isSelected ? 'true' : 'false'}"
          >
            <span
              class="nb-tpl-thumb"
              style="background:linear-gradient(145deg, ${escapeAttr(gradA)} 0%, ${escapeAttr(gradB)} 100%);"
            >
              ${
                isPinned
                  ? `<span class="nb-tpl-pin-badge" title="${
                      tpl.adminPinned ? 'مثبّت من الإدارة' : 'مثبّت من قِبلك'
                    }">${iconHtml('pin', 'hp-icon hp-icon-sm')}</span>`
                  : ''
              }
              <span class="nb-tpl-thumb-tag">${escapeHtml(tpl.category || 'قالب')}</span>
              <span class="nb-tpl-thumb-lines" aria-hidden="true"><span></span><span></span></span>
            </span>
            <span class="nb-tpl-name">${escapeHtml(tpl.name)}</span>
          </button>
        `;
      })
      .join('');

    renderIcons(rail);
  };

  const renderCoverReadyNoticeUI = () => {
    const badgeHost = container.querySelector('[data-nb-cover-status-pill]');
    if (!badgeHost) return;
    if (form.coverImageUrl) {
      badgeHost.innerHTML = `
        <span class="hp-badge hp-badge-success">
          ${iconHtml('check-circle-2', 'hp-icon hp-icon-sm')}
          <span>صورة الخبر معتمدة وجاهزة للنشر</span>
        </span>
      `;
      renderIcons(badgeHost);
    } else {
      badgeHost.innerHTML = '';
    }
  };

  const renderTemplateControlsUI = () => {
    const controlsHost = container.querySelector('[data-nb-tpl-controls]');
    if (!controlsHost) return;

    const tpl = getSelectedTemplate();
    const fonts = getAvailableTemplateFonts();
    const st = templateEditorState;
    const isUserPinned = Boolean(tpl.userPinned);

    let panelHtml = '';

    if (templateStudioTab === 'text') {
      panelHtml = `
        <div class="nb-field">
          <label class="nb-label" for="nb-tpl-headline">
            ${iconHtml('type', 'hp-icon hp-icon-sm')}
            <span>النص الظاهر على الصورة</span>
          </label>
          <textarea
            id="nb-tpl-headline"
            class="nb-textarea"
            rows="2"
            placeholder="اكتب نص الخبر الذي سيظهر على القالب..."
          >${escapeHtml(st.headlineText)}</textarea>
        </div>

        <div class="nb-two-cols">
          <div class="nb-field">
            <label class="nb-label" for="nb-tpl-badge">شارة القالب (مثل: عاجل)</label>
            <input
              id="nb-tpl-badge"
              type="text"
              class="nb-input"
              maxlength="40"
              value="${escapeAttr(st.badgeText)}"
              placeholder="عاجل / تصريح خاص"
            >
          </div>

          <div class="nb-field">
            <label class="nb-label" for="nb-tpl-sub">السطر الثانوي / المصدر</label>
            <input
              id="nb-tpl-sub"
              type="text"
              class="nb-input"
              maxlength="90"
              value="${escapeAttr(st.subtitleText)}"
              placeholder="حجرية برس — خاص"
            >
          </div>
        </div>

        <div class="nb-chips-wrap">
          <button type="button" class="nb-chip-btn" data-nb-tpl-toggle="showBadge">
            ${st.showBadge ? 'إخفاء الشارة' : 'إظهار الشارة'}
          </button>
          <button type="button" class="nb-chip-btn" data-nb-tpl-toggle="showBrandBar">
            ${st.showBrandBar ? 'إخفاء شريط الهوية' : 'إظهار شريط الهوية'}
          </button>
          <button type="button" class="nb-chip-btn" data-nb-tpl-pin="${escapeAttr(tpl.id)}">
            ${isUserPinned ? 'إلغاء تثبيت القالب عندي' : 'تثبيت هذا القالب عندي'}
          </button>
        </div>
      `;
    } else if (templateStudioTab === 'style') {
      panelHtml = `
        <div class="nb-two-cols">
          <div class="nb-field">
            <label class="nb-label" for="nb-tpl-font">نوع الخط العربي</label>
            <select id="nb-tpl-font" class="nb-select">
              ${fonts
                .map(
                  (f) =>
                    `<option value="${escapeAttr(f.id)}" ${
                      f.id === st.fontFamily ? 'selected' : ''
                    }>${escapeHtml(f.label)}</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="nb-field">
            <span class="nb-label">محاذاة النص</span>
            <div class="nb-pop-row">
              ${[
                { id: 'right', icon: 'align-right', label: 'يمين' },
                { id: 'center', icon: 'align-center', label: 'وسط' },
                { id: 'left', icon: 'align-left', label: 'يسار' },
              ]
                .map(
                  (a) => `
                    <button
                      type="button"
                      class="nb-pop-btn ${st.textAlign === a.id ? 'is-active' : ''}"
                      data-nb-tpl-align="${a.id}"
                      style="flex:1;"
                    >
                      ${iconHtml(a.icon, 'hp-icon hp-icon-sm')}
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>
        </div>

        <div class="nb-range-row">
          <div class="nb-range-head">
            <span>حجم خط العنوان</span>
            <span data-nb-val="fontSize">${st.fontSize} px</span>
          </div>
          <input type="range" class="nb-range" data-nb-range="fontSize" min="28" max="90" value="${st.fontSize}">
        </div>

        <div class="nb-range-row">
          <div class="nb-range-head">
            <span>موضع النص عمودياً (أعلى / أسفل)</span>
            <span data-nb-val="textYPercent">${st.textYPercent}%</span>
          </div>
          <input type="range" class="nb-range" data-nb-range="textYPercent" min="14" max="82" value="${st.textYPercent}">
        </div>

        <div class="nb-two-cols">
          <div class="nb-field">
            <span class="nb-label">لون النص</span>
            <div class="nb-pop-swatches">
              ${TEMPLATE_TEXT_SWATCHES.map(
                (hex) => `
                  <button
                    type="button"
                    class="nb-swatch"
                    style="background:${hex};${
                      st.textColor === hex ? 'border-color:var(--hp-crimson);transform:scale(1.1);' : ''
                    }"
                    data-nb-tpl-tcolor="${hex}"
                  ></button>
                `
              ).join('')}
            </div>
          </div>

          <div class="nb-field">
            <span class="nb-label">اللون البارز والشارة</span>
            <div class="nb-pop-swatches">
              ${TEMPLATE_ACCENT_SWATCHES.map(
                (hex) => `
                  <button
                    type="button"
                    class="nb-swatch"
                    style="background:${hex};${
                      st.accentColor === hex ? 'border-color:var(--hp-ink);transform:scale(1.1);' : ''
                    }"
                    data-nb-tpl-acolor="${hex}"
                  ></button>
                `
              ).join('')}
            </div>
          </div>
        </div>
      `;
    } else {
      panelHtml = `
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" style="flex:1;" data-nb-action="pick-tpl-photo">
            ${iconHtml('image-plus', 'hp-icon hp-icon-sm')}
            <span>${templatePhotoSrc ? 'تغيير صورة الخلفية' : 'إضافة صورة داخل القالب'}</span>
          </button>
          ${
            templatePhotoSrc
              ? `
                <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-nb-action="clear-tpl-photo">
                  ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                  <span>إزالة</span>
                </button>
              `
              : ''
          }
        </div>

        <div class="nb-field">
          <span class="nb-label">شكل إطار الصورة</span>
          <div class="nb-chips-wrap">
            ${[
              { id: 'full', label: 'ملء التصميم' },
              { id: 'top-card', label: 'بطاقة علوية' },
              { id: 'framed', label: 'إطار منحني' },
              { id: 'circle', label: 'دائري للشخصيات' },
              { id: 'none', label: 'نص بدون صورة' },
            ]
              .map(
                (fr) => `
                  <button
                    type="button"
                    class="nb-pop-btn ${st.photoFrame === fr.id ? 'is-active' : ''}"
                    data-nb-tpl-frame="${fr.id}"
                    style="height:34px;font-size:0.75rem;"
                  >
                    ${escapeHtml(fr.label)}
                  </button>
                `
              )
              .join('')}
          </div>
        </div>

        <div class="nb-range-row">
          <div class="nb-range-head">
            <span>حجم وتكبير الصورة</span>
            <span data-nb-val="photoScale">${st.photoScale}%</span>
          </div>
          <input type="range" class="nb-range" data-nb-range="photoScale" min="80" max="220" value="${st.photoScale}">
        </div>

        <div class="nb-two-cols">
          <div class="nb-range-row">
            <div class="nb-range-head">
              <span>إزاحة أفقية</span>
              <span data-nb-val="photoOffsetX">${st.photoOffsetX}</span>
            </div>
            <input type="range" class="nb-range" data-nb-range="photoOffsetX" min="-60" max="60" value="${st.photoOffsetX}">
          </div>

          <div class="nb-range-row">
            <div class="nb-range-head">
              <span>إزاحة عمودية</span>
              <span data-nb-val="photoOffsetY">${st.photoOffsetY}</span>
            </div>
            <input type="range" class="nb-range" data-nb-range="photoOffsetY" min="-60" max="60" value="${st.photoOffsetY}">
          </div>
        </div>

        <div class="nb-range-row">
          <div class="nb-range-head">
            <span>تعتيم الخلفية لوضوح النص</span>
            <span data-nb-val="overlayOpacity">${st.overlayOpacity}%</span>
          </div>
          <input type="range" class="nb-range" data-nb-range="overlayOpacity" min="0" max="95" value="${st.overlayOpacity}">
        </div>
      `;
    }

    controlsHost.innerHTML = panelHtml;
    renderIcons(controlsHost);
  };

  const renderDirectUploadAreaUI = (busyText = '') => {
    const host = container.querySelector('[data-nb-direct-upload-host]');
    if (!host) return;

    if (isUploadingCover) {
      host.innerHTML = `
        <div class="nb-upload-drop" style="pointer-events:none;opacity:0.85;">
          <span class="hp-spinner" aria-hidden="true"></span>
          <strong style="font-size:0.9rem;">${escapeHtml(busyText || 'جارٍ رفع الصورة...')}</strong>
          <span style="font-size:0.76rem;color:var(--hp-ink-muted);">ضغط ذكي WebP + منع التكرار تلقائياً</span>
        </div>
      `;
      return;
    }

    if (form.coverImageUrl) {
      host.innerHTML = `
        <div class="nb-cover-ready">
          <img src="${escapeAttr(form.coverImageUrl)}" alt="الصورة البارزة للخبر">
          <div class="nb-cover-ready-foot">
            <span>${escapeHtml(form.coverImageMetaText || 'صورة جاهزة للنشر')}</span>
            <div style="display:flex;gap:6px;">
              <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-nb-action="pick-cover">
                ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
                <span>تغيير</span>
              </button>
              <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-nb-action="remove-cover" aria-label="حذف الصورة">
                ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
              </button>
            </div>
          </div>
        </div>
        <div class="nb-field">
          <label class="nb-label" for="nb-cover-caption">وصف الصورة (اختياري)</label>
          <input
            id="nb-cover-caption"
            type="text"
            class="nb-input"
            maxlength="220"
            value="${escapeAttr(form.coverImageCaption)}"
            placeholder="تعليق قصير أسفل الصورة البارزة"
          >
        </div>
      `;
      renderIcons(host);
      return;
    }

    host.innerHTML = `
      <button type="button" class="nb-upload-drop" data-nb-action="pick-cover">
        <span class="nb-upload-icon">${iconHtml('image-plus', 'hp-icon hp-icon-lg')}</span>
        <strong style="font-size:0.92rem;">اختر صورة جاهزة من الهاتف</strong>
        <span style="font-size:0.76rem;color:var(--hp-ink-muted);">تُضغط تلقائياً إلى WebP وتُرفع فوراً إلى R2</span>
      </button>
    `;
    renderIcons(host);
  };

  // ===========================================================================
  // 10. رسم الشاشة الكاملة حسب الخطوة النشطة (1 / 2 / 3)
  // ===========================================================================

  const buildStepStripHtml = () => {
    const steps = [
      { n: 1, label: 'الكتابة' },
      { n: 2, label: 'التفاصيل' },
      { n: 3, label: 'الصورة' },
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

    const stepClass =
      currentStep === 2 ? 'is-step-details' : currentStep === 3 ? 'is-step-media' : '';

    let topBarHtml = '';
    let mainContentHtml = '';

    // -------------------------------------------------------------------------
    // الخطوة 1: الدفتر الأبيض بملء الشاشة على أسلوب Samsung Notes
    // -------------------------------------------------------------------------
    if (currentStep === 1) {
      topBarHtml = `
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
      `;

      const initialHtml = buildInitialEditorHtml(form);

      mainContentHtml = `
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
            placeholder="العنوان"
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
    // الخطوة 2: التفاصيل المبسّطة + التقويم الذكي + سرية الكاتب (بلا إعلانات)
    // -------------------------------------------------------------------------
    else if (currentStep === 2) {
      const sectionOptionsHtml = sections
        .map(
          (sec) =>
            `<option value="${escapeAttr(sec.id)}" ${
              sec.id === form.sectionId ? 'selected' : ''
            }>${escapeHtml(sec.name)}</option>`
        )
        .join('');

      const govOptionsHtml = YEMEN_GOVERNORATES.map(
        (gov) =>
          `<option value="${escapeAttr(gov.id)}" ${
            gov.id === form.governorateId ? 'selected' : ''
          }>${escapeHtml(gov.name)}</option>`
      ).join('');

      const sourceChipsHtml = suggestedSources
        .map(
          (src) =>
            `<button type="button" class="nb-chip-btn" data-nb-source-chip="${escapeAttr(
              src
            )}">${escapeHtml(src)}</button>`
        )
        .join('');

      const isPersonalAuthor = form.authorVisibility === AUTHOR_VISIBILITY.PERSONAL;

      topBarHtml = `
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
      `;

      mainContentHtml = `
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
            <h2 class="nb-card-title">
              ${iconHtml('layers', 'hp-icon hp-icon-sm')}
              <span>القسم والميدان</span>
            </h2>

            <div class="nb-two-cols">
              <div class="nb-field">
                <label class="nb-label" for="nb-section">القسم الرئيسي</label>
                <select id="nb-section" class="nb-select">${sectionOptionsHtml}</select>
              </div>
              <div class="nb-field">
                <label class="nb-label" for="nb-subcategory">التصنيف الفرعي</label>
                <select id="nb-subcategory" class="nb-select"></select>
              </div>
            </div>

            <div class="nb-field">
              <label class="nb-label" for="nb-governorate">
                ${iconHtml('map-pin', 'hp-icon hp-icon-sm')}
                <span>المحافظة اليمنية</span>
              </label>
              <select id="nb-governorate" class="nb-select">${govOptionsHtml}</select>
            </div>
          </section>

          <section class="nb-card">
            <h2 class="nb-card-title">
              ${iconHtml('radio', 'hp-icon hp-icon-sm')}
              <span>المصدر والوسوم</span>
            </h2>

            <div class="nb-field">
              <label class="nb-label" for="nb-source">المصدر التحريري</label>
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
              <label class="nb-label" for="nb-tag-input">الوسوم (Tags)</label>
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
          </section>

          <section class="nb-card">
            <h2 class="nb-card-title">
              ${iconHtml('shield-check', 'hp-icon hp-icon-sm')}
              <span>السرية والجدولة</span>
            </h2>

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

            <details class="nb-details-fold" ${form.lead || form.reviewNote ? 'open' : ''}>
              <summary>
                <span>خيارات إضافية (مقدمة مخصصة / ملاحظة المراجعة)</span>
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
                  <label class="nb-label" for="nb-review-note">ملاحظة داخلية لغرفة المراجعة</label>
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
    // الخطوة 3: الصورة، البحث الذكي، بطاقات القوالب المربعة، المونتاج، والنشر
    // -------------------------------------------------------------------------
    else {
      topBarHtml = `
        <header class="nb-top">
          <button type="button" class="nb-top-icon-btn" data-nb-goto-step="2" aria-label="العودة للتفاصيل">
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
      `;

      mainContentHtml = `
        <div class="nb-step-body">
          <div class="nb-mode-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              class="nb-mode-tab ${mediaMode === 'template' ? 'is-active' : ''}"
              data-nb-media-mode="template"
              aria-selected="${mediaMode === 'template' ? 'true' : 'false'}"
            >
              ${iconHtml('sparkles', 'hp-icon hp-icon-sm')}
              <span>تصميم بقالب جاهز</span>
            </button>
            <button
              type="button"
              role="tab"
              class="nb-mode-tab ${mediaMode === 'upload' ? 'is-active' : ''}"
              data-nb-media-mode="upload"
              aria-selected="${mediaMode === 'upload' ? 'true' : 'false'}"
            >
              ${iconHtml('upload', 'hp-icon hp-icon-sm')}
              <span>رفع صورة جاهزة</span>
            </button>
          </div>

          <div data-nb-cover-status-pill></div>

          ${
            mediaMode === 'template'
              ? `
                <section class="nb-card">
                  <div class="nb-search-wrap">
                    <span class="nb-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
                    <input
                      id="nb-tpl-search"
                      type="search"
                      class="nb-search-input"
                      value="${escapeAttr(templateQuery)}"
                      placeholder="ابحث بذكاء عن قالب (عاجل، تصريح، تقرير، ميداني...)"
                      autocomplete="off"
                    >
                    ${
                      templateQuery
                        ? `<button type="button" class="nb-search-clear" data-nb-action="clear-tpl-search" aria-label="مسح البحث">${iconHtml(
                            'x',
                            'hp-icon hp-icon-sm'
                          )}</button>`
                        : ''
                    }
                  </div>

                  <div class="nb-tpl-rail" data-nb-tpl-rail aria-label="قائمة القوالب المتاحة"></div>
                </section>

                <section class="nb-card">
                  <div class="nb-canvas-stage">
                    <canvas id="nb-tpl-canvas" width="1080" height="1080"></canvas>
                  </div>

                  <div class="nb-studio-tabs" role="tablist">
                    <button type="button" class="nb-studio-tab ${templateStudioTab === 'text' ? 'is-active' : ''}" data-nb-studio-tab="text">
                      ${iconHtml('type', 'hp-icon hp-icon-sm')}
                      <span>النص والشارة</span>
                    </button>
                    <button type="button" class="nb-studio-tab ${templateStudioTab === 'style' ? 'is-active' : ''}" data-nb-studio-tab="style">
                      ${iconHtml('sliders-horizontal', 'hp-icon hp-icon-sm')}
                      <span>الخط والموضع</span>
                    </button>
                    <button type="button" class="nb-studio-tab ${templateStudioTab === 'photo' ? 'is-active' : ''}" data-nb-studio-tab="photo">
                      ${iconHtml('image', 'hp-icon hp-icon-sm')}
                      <span>الصورة والإطار</span>
                    </button>
                  </div>

                  <div data-nb-tpl-controls style="display:flex;flex-direction:column;gap:12px;"></div>

                  <div class="nb-export-bar">
                    <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-nb-action="apply-template-cover">
                      ${iconHtml('check', 'hp-icon hp-icon-sm')}
                      <span>اعتماد للخبر</span>
                    </button>
                    <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-nb-action="download-template">
                      ${iconHtml('download', 'hp-icon hp-icon-sm')}
                      <span>تحميل</span>
                    </button>
                    <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-nb-action="share-template">
                      ${iconHtml('share-2', 'hp-icon hp-icon-sm')}
                      <span>مشاركة</span>
                    </button>
                  </div>
                </section>
              `
              : `
                <section class="nb-card">
                  <h2 class="nb-card-title">
                    ${iconHtml('image', 'hp-icon hp-icon-sm')}
                    <span>الصورة البارزة المباشرة</span>
                  </h2>
                  <div data-nb-direct-upload-host style="display:flex;flex-direction:column;gap:12px;"></div>
                </section>
              `
          }
        </div>
      `;
    }

    container.innerHTML = `
      <div class="nb-app ${stepClass}">
        ${topBarHtml}
        ${mainContentHtml}
        <input type="file" id="nb-cover-file" accept="image/*" hidden>
        <input type="file" id="nb-inline-file" accept="image/*" hidden>
        <input type="file" id="nb-tpl-photo-file" accept="image/*" hidden>
      </div>
    `;

    renderIcons(container);

    if (currentStep === 1) {
      const titleEl = container.querySelector('#nb-paper-title');
      autoResizeTextarea(titleEl);
      updateMicroMetaUI();
    } else if (currentStep === 2) {
      renderSubcategoriesOptions();
      renderTagsUI();
      renderScheduleButtonUI();
    } else if (currentStep === 3) {
      renderCoverReadyNoticeUI();
      if (mediaMode === 'template') {
        renderTemplateRailUI();
        renderTemplateControlsUI();
        scheduleCanvasRedraw();
      } else {
        renderDirectUploadAreaUI();
      }
    }

    syncAdaptiveDockForStep();
  };

  renderCurrentStep();

  // ===========================================================================
  // 11. معالجة كافة أحداث التفاعل في الخطوات الثلاث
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

  const onInput = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    // الخطوة 1: العنوان والمتن
    if (target.id === 'nb-paper-title' && target instanceof HTMLTextAreaElement) {
      form.title = target.value;
      autoResizeTextarea(target);
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-paper-editor') {
      captureEditorSelection();
      syncEditorToForm();

      // إغلاق الدرج الفرعي تلقائياً عند الكتابة المسترسلة وتفعيل وضع التركيز بهدوء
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

    // الخطوة 2: التفاصيل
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

    // الخطوة 3: البحث الذكي الفوري في القوالب وتحديث المونتاج الحي
    if (target.id === 'nb-tpl-search' && target instanceof HTMLInputElement) {
      templateQuery = target.value;
      renderTemplateRailUI();
      return;
    }

    if (target.id === 'nb-tpl-headline' && target instanceof HTMLTextAreaElement) {
      templateEditorState.headlineText = target.value;
      templateDirtySinceLastUpload = true;
      scheduleCanvasRedraw();
      return;
    }

    if (target.id === 'nb-tpl-badge' && target instanceof HTMLInputElement) {
      templateEditorState.badgeText = target.value;
      templateDirtySinceLastUpload = true;
      scheduleCanvasRedraw();
      return;
    }

    if (target.id === 'nb-tpl-sub' && target instanceof HTMLInputElement) {
      templateEditorState.subtitleText = target.value;
      templateDirtySinceLastUpload = true;
      scheduleCanvasRedraw();
      return;
    }

    const rangeKey = target.getAttribute('data-nb-range');
    if (rangeKey && target instanceof HTMLInputElement) {
      const val = Number(target.value);
      templateEditorState[rangeKey] = val;
      templateDirtySinceLastUpload = true;
      const valLabel = container.querySelector(`[data-nb-val="${rangeKey}"]`);
      if (valLabel) {
        valLabel.textContent =
          rangeKey === 'fontSize'
            ? `${val} px`
            : rangeKey === 'photoOffsetX' || rangeKey === 'photoOffsetY'
            ? String(val)
            : `${val}%`;
      }
      scheduleCanvasRedraw();
    }
  };

  const onChange = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    // مربعات الاختيار داخل قائمة المهام في الدفتر
    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      const checkRow = target.closest('.nb-check-item');
      if (checkRow) {
        checkRow.classList.toggle('is-checked', target.checked);
        syncEditorToForm();
      }
      return;
    }

    if (target.id === 'nb-section' && target instanceof HTMLSelectElement) {
      form.sectionId = target.value;
      renderSubcategoriesOptions();
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-subcategory' && target instanceof HTMLSelectElement) {
      form.subcategory = target.value;
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-governorate' && target instanceof HTMLSelectElement) {
      form.governorateId = target.value;
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-tpl-font' && target instanceof HTMLSelectElement) {
      templateEditorState.fontFamily = target.value;
      templateDirtySinceLastUpload = true;
      scheduleCanvasRedraw();
      return;
    }

    if (target.id === 'nb-cover-file' && target instanceof HTMLInputElement) {
      const picked = target.files?.[0];
      target.value = '';
      if (picked) handleCoverUploadFile(picked);
      return;
    }

    if (target.id === 'nb-inline-file' && target instanceof HTMLInputElement) {
      const picked = target.files?.[0];
      target.value = '';
      if (picked) handleInlineImageUploadFile(picked);
      return;
    }

    if (target.id === 'nb-tpl-photo-file' && target instanceof HTMLInputElement) {
      const picked = target.files?.[0];
      target.value = '';
      if (picked) {
        if (templatePhotoObjectUrl) {
          URL.revokeObjectURL(templatePhotoObjectUrl);
        }
        templatePhotoObjectUrl = URL.createObjectURL(picked);
        templatePhotoSrc = templatePhotoObjectUrl;
        templateDirtySinceLastUpload = true;
        if (templateEditorState.photoFrame === 'none') {
          templateEditorState.photoFrame = 'full';
        }
        renderTemplateControlsUI();
        scheduleCanvasRedraw();
      }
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

    // 1) التنقل بين الخطوات عبر مؤشر الخطوات العلوي
    const stepBtn = targetEl.closest('[data-nb-goto-step]');
    if (stepBtn instanceof HTMLButtonElement) {
      const targetStep = Number.parseInt(stepBtn.getAttribute('data-nb-goto-step') || '1', 10);
      goToStep(targetStep);
      return;
    }

    // 2) تبديل وضع الخطوة 3 (قالب جاهز / رفع مباشر)
    const modeBtn = targetEl.closest('[data-nb-media-mode]');
    if (modeBtn instanceof HTMLButtonElement) {
      const nextMode = modeBtn.getAttribute('data-nb-media-mode');
      if (nextMode && nextMode !== mediaMode) {
        mediaMode = nextMode;
        renderCurrentStep();
      }
      return;
    }

    // 3) اختيار قالب من صف البطاقات المربعة
    const tplCard = targetEl.closest('[data-nb-select-tpl]');
    if (tplCard instanceof HTMLButtonElement) {
      const tplId = tplCard.getAttribute('data-nb-select-tpl');
      if (tplId) applyTemplateSelection(tplId);
      return;
    }

    // 4) تبويبات استوديو المونتاج داخل الخطوة 3
    const studioTabBtn = targetEl.closest('[data-nb-studio-tab]');
    if (studioTabBtn instanceof HTMLButtonElement) {
      const tab = studioTabBtn.getAttribute('data-nb-studio-tab');
      if (tab && tab !== templateStudioTab) {
        templateStudioTab = tab;
        container.querySelectorAll('[data-nb-studio-tab]').forEach((el) => {
          el.classList.toggle('is-active', el.getAttribute('data-nb-studio-tab') === tab);
        });
        renderTemplateControlsUI();
      }
      return;
    }

    // 5) أزرار تخصيص القالب (المحاذاة، الألوان، الإطار، الإظهار، التثبيت)
    const alignBtn = targetEl.closest('[data-nb-tpl-align]');
    if (alignBtn instanceof HTMLButtonElement) {
      templateEditorState.textAlign = alignBtn.getAttribute('data-nb-tpl-align') || 'right';
      templateDirtySinceLastUpload = true;
      renderTemplateControlsUI();
      scheduleCanvasRedraw();
      return;
    }

    const tColorBtn = targetEl.closest('[data-nb-tpl-tcolor]');
    if (tColorBtn instanceof HTMLButtonElement) {
      templateEditorState.textColor = tColorBtn.getAttribute('data-nb-tpl-tcolor') || '#ffffff';
      templateDirtySinceLastUpload = true;
      renderTemplateControlsUI();
      scheduleCanvasRedraw();
      return;
    }

    const aColorBtn = targetEl.closest('[data-nb-tpl-acolor]');
    if (aColorBtn instanceof HTMLButtonElement) {
      templateEditorState.accentColor = aColorBtn.getAttribute('data-nb-tpl-acolor') || '#e11d48';
      templateDirtySinceLastUpload = true;
      renderTemplateControlsUI();
      scheduleCanvasRedraw();
      return;
    }

    const frameBtn = targetEl.closest('[data-nb-tpl-frame]');
    if (frameBtn instanceof HTMLButtonElement) {
      templateEditorState.photoFrame = frameBtn.getAttribute('data-nb-tpl-frame') || 'full';
      templateDirtySinceLastUpload = true;
      renderTemplateControlsUI();
      scheduleCanvasRedraw();
      return;
    }

    const tplToggleBtn = targetEl.closest('[data-nb-tpl-toggle]');
    if (tplToggleBtn instanceof HTMLButtonElement) {
      const key = tplToggleBtn.getAttribute('data-nb-tpl-toggle');
      if (key === 'showBadge' || key === 'showBrandBar') {
        templateEditorState[key] = !templateEditorState[key];
        templateDirtySinceLastUpload = true;
        renderTemplateControlsUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    const pinBtn = targetEl.closest('[data-nb-tpl-pin]');
    if (pinBtn instanceof HTMLButtonElement) {
      const tplId = pinBtn.getAttribute('data-nb-tpl-pin') || '';
      const nowPinned = toggleUserPinnedTemplate(tplId);
      allTemplates = allTemplates.map((t) =>
        t.id === tplId
          ? { ...t, userPinned: nowPinned, isPinned: Boolean(t.adminPinned || nowPinned) }
          : t
      );
      allTemplates.sort((a, b) => {
        const sA = (a.adminPinned ? 2 : 0) + (a.userPinned ? 1 : 0);
        const sB = (b.adminPinned ? 2 : 0) + (b.userPinned ? 1 : 0);
        return sB - sA;
      });
      templateSearchIndex.updateItems(allTemplates);
      renderTemplateRailUI();
      renderTemplateControlsUI();
      showToast(nowPinned ? 'تم تثبيت القالب في قائمتك.' : 'تم إلغاء تثبيت القالب.', {
        type: 'info',
        duration: 2400,
      });
      return;
    }

    // 6) رقائق المصادر وحذف الوسوم
    const sourceChip = targetEl.closest('[data-nb-source-chip]');
    if (sourceChip instanceof HTMLButtonElement) {
      const val = sourceChip.getAttribute('data-nb-source-chip') || '';
      form.sourceLabel = val;
      const inp = container.querySelector('#nb-source');
      if (inp instanceof HTMLInputElement) inp.value = val;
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

    // 7) مفاتيح التبديل (سرية اسم الكاتب + عاجل)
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

    // 8) الإجراءات العامة للدفتر والتقويم الذكي والتصدير
    const actionBtn = targetEl.closest('[data-nb-action]');
    if (actionBtn instanceof HTMLButtonElement) {
      const action = actionBtn.getAttribute('data-nb-action');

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

      if (action === 'clear-tpl-search') {
        templateQuery = '';
        const inp = container.querySelector('#nb-tpl-search');
        if (inp instanceof HTMLInputElement) {
          inp.value = '';
          inp.focus();
        }
        renderTemplateRailUI();
        return;
      }

      if (action === 'pick-tpl-photo') {
        const inp = container.querySelector('#nb-tpl-photo-file');
        if (inp instanceof HTMLInputElement) inp.click();
        return;
      }

      if (action === 'clear-tpl-photo') {
        if (templatePhotoObjectUrl) {
          URL.revokeObjectURL(templatePhotoObjectUrl);
          templatePhotoObjectUrl = '';
        }
        templatePhotoSrc = '';
        templateDirtySinceLastUpload = true;
        renderTemplateControlsUI();
        scheduleCanvasRedraw();
        return;
      }

      if (action === 'apply-template-cover') {
        await handleExportTemplateToPost(actionBtn, { silent: false });
        return;
      }

      if (action === 'download-template') {
        const canvas = container.querySelector('#nb-tpl-canvas');
        if (!(canvas instanceof HTMLCanvasElement)) return;
        setButtonBusy(actionBtn, true, 'جارٍ الحفظ...');
        try {
          await renderTemplateToCanvas(
            canvas,
            getSelectedTemplate(),
            templateEditorState,
            templatePhotoSrc
          );
          await downloadCanvasImage(canvas, form.title || getSelectedTemplate().name);
          showToast('تم تحميل الصورة إلى جهازك بجودة عالية.', { type: 'success' });
        } catch (err) {
          showToast(err?.message || 'تعذّر تحميل الصورة.', { type: 'error' });
        } finally {
          if (!disposed) setButtonBusy(actionBtn, false);
        }
        return;
      }

      if (action === 'share-template') {
        const canvas = container.querySelector('#nb-tpl-canvas');
        if (!(canvas instanceof HTMLCanvasElement)) return;
        setButtonBusy(actionBtn, true, 'تجهيز...');
        try {
          await renderTemplateToCanvas(
            canvas,
            getSelectedTemplate(),
            templateEditorState,
            templatePhotoSrc
          );
          const res = await shareCanvasImage(canvas, {
            title: form.title || ORG_INFO.defaultAuthorName,
            text: form.title || '',
            baseName: getSelectedTemplate().name,
          });
          if (res.downloaded) {
            showToast('تم تحميل الصورة لمشاركتها من جهازك.', { type: 'info' });
          }
        } catch (err) {
          if (err?.name !== 'AbortError') {
            showToast(err?.message || 'تعذّرت مشاركة الصورة.', { type: 'error' });
          }
        } finally {
          if (!disposed) setButtonBusy(actionBtn, false);
        }
        return;
      }

      if (action === 'pick-cover') {
        const inp = container.querySelector('#nb-cover-file');
        if (inp instanceof HTMLInputElement) inp.click();
        return;
      }

      if (action === 'remove-cover') {
        form.coverImageUrl = '';
        form.coverImageKey = '';
        form.coverImageSha256 = '';
        form.coverImageCaption = '';
        form.coverImageMetaText = '';
        renderDirectUploadAreaUI();
        renderCoverReadyNoticeUI();
        scheduleLocalAutosave();
        return;
      }

      if (action === 'new-blank') {
        if (hasAnyContent(form)) {
          const ok = await confirmModal({
            title: 'بدء منشور جديد فارغ',
            icon: 'file-plus-2',
            tone: 'warning',
            message: 'سيتم تفريغ الدفتر وحذف المسودة المحلية الحالية على هذا الجهاز. هل تريد المتابعة؟',
            confirmText: 'البدء من جديد',
            cancelText: 'إلغاء',
          });
          if (!ok || disposed) return;
        }

        removeLocalDraft(localDraftKey);
        Object.assign(form, createEmptyFormState(sections));
        localDraftKey = getLocalDraftKey(currentUid, '');
        if (templatePhotoObjectUrl) {
          URL.revokeObjectURL(templatePhotoObjectUrl);
          templatePhotoObjectUrl = '';
        }
        templatePhotoSrc = '';
        templateEditorState = buildDefaultEditorStateForTemplate(getSelectedTemplate());
        templateDirtySinceLastUpload = false;
        currentStep = 1;
        readPreviewMode = false;
        isDirty = false;
        markUnsavedChanges(false);
        saveStateTone = 'idle';
        saveStateLabel = 'دفتر جديد';
        renderCurrentStep();
        showToast('تم فتح دفتر أبيض جديد.', { type: 'info' });
      }
      return;
    }

    // 9) النقر داخل الورقة البيضاء يعيد إظهار شريط الأدوات إذا كان مطوياً للتركيز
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
    if (autosaveTimer) window.clearTimeout(autosaveTimer);
    if (canvasRenderRaf) window.cancelAnimationFrame(canvasRenderRaf);
    if (templatePhotoObjectUrl) {
      URL.revokeObjectURL(templatePhotoObjectUrl);
      templatePhotoObjectUrl = '';
    }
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
