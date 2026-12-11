// =============================================================================
// شاشة «الدفتر المركّز» للكتابة والنشر السريع — استوديو حجرية برس (Hujariya Press)
// المرحلة 1 — كتابة، تنسيق، رفع صور ذكي لـ R2، حفظ تلقائي، وحوكمة النشر وسرية الكاتب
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
import { navigateTo } from '../../core/router.js';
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
import { uploadImageSmart } from '../../services/media-service.js';
import {
  calculateReadingStats,
  canCurrentUserPublishDirectly,
  getPostById,
  normalizeTags,
  renderBodyToSafeHtml,
  savePost,
} from '../../services/posts-service.js';

// =============================================================================
// 1. تحميل تنسيقات الدفتر كسولاً مرة واحدة دون إثقال الإقلاع
// =============================================================================

function ensureNotebookStylesheet() {
  if (document.getElementById('hp-notebook-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-notebook-css';
  link.rel = 'stylesheet';
  link.href = './css/notebook.css';
  document.head.appendChild(link);
}

// =============================================================================
// 2. أدوات المسودات المحلية والتواريخ والنصوص
// =============================================================================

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

function toLocalDatetimeInputValue(value) {
  const date = normalizeToDate(value);
  if (!date) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function createEmptyFormState(sections) {
  const firstSection = sections[0] || DEFAULT_SECTIONS[0];
  return {
    postId: '',
    status: POST_STATUSES.DRAFT,
    title: '',
    lead: '',
    body: '',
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
    isSponsored: false,
    sponsorName: '',
    scheduledFor: '',
    reviewNote: '',
    dossierId: '',
    liveCoverageId: '',
    contextLabel: '',
  };
}

function hasAnyContent(form) {
  return Boolean(
    form.title.trim() ||
      form.lead.trim() ||
      form.body.trim() ||
      form.coverImageUrl.trim() ||
      form.tags.length > 0
  );
}

/**
 * تعديل ارتفاع مربع العنوان تلقائياً بما يلائم النص المكتوب.
 */
function autoResizeTextarea(textarea) {
  if (!(textarea instanceof HTMLTextAreaElement)) return;
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.max(58, textarea.scrollHeight)}px`;
}

// =============================================================================
// 3. نقطة الدخول الرئيسية لرسم شاشة «الدفتر المركّز»
// =============================================================================

export async function renderNotebookView(container, params = {}) {
  if (!container) return () => {};
  ensureNotebookStylesheet();

  let disposed = false;
  let autosaveTimer = null;
  let previewMode = false;
  let isUploadingCover = false;
  let isUploadingInline = false;
  let isDirty = false;
  let saveStateLabel = 'مسودة جديدة';
  let saveStateTone = 'idle'; // idle | dirty | saved | saving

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
  const allowAds = isAdmin(state) || hasPermission('canManageAds', state);
  const displayName = staff.displayName || user.displayName || ORG_INFO.defaultAuthorName;

  const targetPostId = String(params?.postId || params?.id || '').trim();
  const form = createEmptyFormState(sections);

  // 1) إذا فُتح الدفتر لتعديل مادة قائمة في Firestore
  if (targetPostId) {
    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:center;gap:10px;padding:48px 12px;color:var(--hp-crimson);font-weight:700;">
        <span class="hp-spinner" aria-hidden="true"></span>
        <span>جارٍ فتح المادة التحريرية...</span>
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
        form.isSponsored = Boolean(existing.isSponsored);
        form.sponsorName = existing.sponsorName || '';
        form.scheduledFor = toLocalDatetimeInputValue(existing.scheduledFor);
        form.reviewNote = existing.reviewNote || '';
        form.dossierId = existing.dossierId || '';
        form.liveCoverageId = existing.liveCoverageId || '';
        form.contextLabel = `تعديل مادة محفوظة (${POST_STATUS_META[form.status]?.label || form.status})`;
        saveStateLabel = 'محمّلة من السحابة';
        saveStateTone = 'saved';
      }
    } catch (err) {
      if (disposed) return () => {};
      showToast(`تعذّر تحميل المادة: ${err?.message || ''}`, { type: 'error' });
    }
  }

  // 2) التحقق من وجود سياق تسليم من وحدة أخرى (تغطية حية / قضية / مونتاج صور)
  const handoff = consumeModuleHandoff('notebook');
  if (handoff && typeof handoff === 'object') {
    if (handoff.title && !form.title) form.title = String(handoff.title);
    if (handoff.lead && !form.lead) form.lead = String(handoff.lead);
    if (handoff.body && !form.body) form.body = String(handoff.body);
    if (handoff.coverImageUrl) {
      form.coverImageUrl = String(handoff.coverImageUrl);
      form.coverImageKey = String(handoff.coverImageKey || '');
      form.coverImageSha256 = String(handoff.coverImageSha256 || '');
    }
    if (handoff.sectionId) form.sectionId = String(handoff.sectionId);
    if (handoff.governorateId) form.governorateId = String(handoff.governorateId);
    if (handoff.dossierId) form.dossierId = String(handoff.dossierId);
    if (handoff.liveCoverageId) form.liveCoverageId = String(handoff.liveCoverageId);
    if (handoff.contextLabel) form.contextLabel = String(handoff.contextLabel);
    isDirty = true;
    markUnsavedChanges(true);
  }

  // 3) استعادة المسودة المحلية المحفوظة تلقائياً على الهاتف (للدفتر الجديد أو التعديل المعلّق)
  let localDraftKey = getLocalDraftKey(currentUid, form.postId);
  const recoveredDraft = !handoff ? readLocalDraft(localDraftKey) : null;

  if (recoveredDraft && hasAnyContent(recoveredDraft)) {
    const recoveredAt = recoveredDraft.savedAt ? formatRelativeTimeAr(recoveredDraft.savedAt) : '';
    Object.assign(form, {
      title: typeof recoveredDraft.title === 'string' ? recoveredDraft.title : form.title,
      lead: typeof recoveredDraft.lead === 'string' ? recoveredDraft.lead : form.lead,
      body: typeof recoveredDraft.body === 'string' ? recoveredDraft.body : form.body,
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
      isSponsored: Boolean(recoveredDraft.isSponsored),
      sponsorName: recoveredDraft.sponsorName || '',
      scheduledFor: recoveredDraft.scheduledFor || '',
      reviewNote: recoveredDraft.reviewNote || '',
    });
    isDirty = true;
    markUnsavedChanges(true);
    saveStateLabel = recoveredAt ? `مسودة محلية مستعادة (${recoveredAt})` : 'مسودة محلية مستعادة';
    saveStateTone = 'dirty';
  }

  // ---------------------------------------------------------------------------
  // أدوات تحديث عناصر محددة في الواجهة دون إعادة رسم كامل المربع أثناء الكتابة
  // ---------------------------------------------------------------------------

  const updateSavePillUI = () => {
    const pill = container.querySelector('[data-nb-save-pill]');
    if (!pill) return;
    pill.className = `nb-save-pill ${
      saveStateTone === 'saved'
        ? 'is-saved'
        : saveStateTone === 'dirty'
        ? 'is-dirty'
        : saveStateTone === 'saving'
        ? 'is-saving'
        : ''
    }`;
    const iconName =
      saveStateTone === 'saved'
        ? 'check-circle-2'
        : saveStateTone === 'saving'
        ? 'loader-2'
        : saveStateTone === 'dirty'
        ? 'cloud-off'
        : 'file-edit';
    pill.innerHTML = `${iconHtml(iconName, 'hp-icon hp-icon-sm')}<span>${escapeHtml(
      saveStateLabel
    )}</span>`;
    renderIcons(pill);
  };

  const updateMetricsUI = () => {
    const metricsEl = container.querySelector('[data-nb-metrics]');
    if (!metricsEl) return;
    const stats = calculateReadingStats(form.title, form.lead, form.body);
    metricsEl.innerHTML = `
      <span class="nb-metric-item">${iconHtml('type', 'hp-icon hp-icon-sm')}<span>${stats.wordCount} كلمة</span></span>
      <span class="nb-metric-item">${iconHtml('clock', 'hp-icon hp-icon-sm')}<span>${stats.readingMinutes} د قراءة</span></span>
    `;
    renderIcons(metricsEl);
  };

  const scheduleLocalAutosave = () => {
    isDirty = hasAnyContent(form);
    markUnsavedChanges(
      isDirty,
      'لديك نص غير منشور في الدفتر المركّز (محفوظ محلياً على جهازك). هل تريد المغادرة الآن؟'
    );

    saveStateTone = isDirty ? 'dirty' : 'idle';
    saveStateLabel = isDirty ? 'تعديلات غير منشورة' : 'مسودة جديدة';
    updateSavePillUI();
    updateMetricsUI();

    if (autosaveTimer) window.clearTimeout(autosaveTimer);
    if (!isDirty) {
      removeLocalDraft(localDraftKey);
      return;
    }

    autosaveTimer = window.setTimeout(() => {
      autosaveTimer = null;
      if (disposed) return;
      const saved = writeLocalDraft(localDraftKey, form);
      if (saved) {
        saveStateTone = 'saved';
        saveStateLabel = 'حُفظ محلياً الآن';
        updateSavePillUI();
      }
    }, 1400);
  };

  const renderTagsUI = () => {
    const wrap = container.querySelector('[data-nb-tags-list]');
    if (!wrap) return;
    if (form.tags.length === 0) {
      wrap.innerHTML =
        '<span style="font-size:0.76rem;color:var(--hp-ink-muted);">لا توجد وسوم مضافة بعد (حد أقصى 12 وسماً).</span>';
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

  const renderCoverCardUI = (busyLabel = '') => {
    const host = container.querySelector('[data-nb-cover-host]');
    if (!host) return;

    if (isUploadingCover) {
      host.innerHTML = `
        <div class="nb-upload-zone is-busy">
          <span class="hp-spinner" aria-hidden="true"></span>
          <div class="nb-upload-title">${escapeHtml(busyLabel || 'جارٍ معالجة ورفع الصورة...')}</div>
          <div class="nb-upload-sub">يتم التحويل التلقائي إلى WebP وفحص البصمة لمنع التكرار</div>
        </div>
      `;
      return;
    }

    if (form.coverImageUrl) {
      host.innerHTML = `
        <div class="nb-cover-preview">
          <img src="${escapeAttr(form.coverImageUrl)}" alt="الصورة البارزة للمادة">
          <div class="nb-cover-meta-bar">
            <span>${escapeHtml(form.coverImageMetaText || 'صورة بارزة جاهزة للنشر')}</span>
            <div class="nb-cover-actions">
              <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-nb-action="pick-cover">
                ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
                <span>استبدال</span>
              </button>
              <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-nb-action="remove-cover" aria-label="إزالة الصورة البارزة">
                ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
              </button>
            </div>
          </div>
        </div>
        <div class="nb-field-group" style="margin-top:4px;">
          <label class="nb-label" for="nb-cover-caption">
            ${iconHtml('captions', 'hp-icon hp-icon-sm')}
            <span>وصف أو تعليق الصورة (اختياري)</span>
          </label>
          <input
            id="nb-cover-caption"
            type="text"
            class="nb-input"
            maxlength="220"
            value="${escapeAttr(form.coverImageCaption)}"
            placeholder="مثال: جانب من السوق المركزي في التربة — عدسة حجرية برس"
          >
        </div>
      `;
      renderIcons(host);
      const captionInput = host.querySelector('#nb-cover-caption');
      if (captionInput) {
        captionInput.addEventListener('input', () => {
          form.coverImageCaption = captionInput.value;
          scheduleLocalAutosave();
        });
      }
      return;
    }

    host.innerHTML = `
      <button type="button" class="nb-upload-zone" data-nb-action="pick-cover">
        <span class="nb-upload-icon">${iconHtml('image-plus', 'hp-icon hp-icon-lg')}</span>
        <span class="nb-upload-title">اختيار صورة بارزة من الهاتف أو الجهاز</span>
        <span class="nb-upload-sub">ضغط ذكي إلى WebP + فحص تلقائي لمنع التكرار قبل الرفع إلى R2</span>
      </button>
    `;
    renderIcons(host);
  };

  const renderPreviewToggleUI = () => {
    const bodyEl = container.querySelector('#nb-body');
    const previewEl = container.querySelector('[data-nb-preview-box]');
    const toggleBtn = container.querySelector('[data-nb-action="toggle-preview"]');
    if (!bodyEl || !previewEl || !toggleBtn) return;

    if (previewMode) {
      const renderedHtml = renderBodyToSafeHtml(form.body);
      previewEl.innerHTML = `
        ${
          form.title
            ? `<h2 style="margin-top:0;color:var(--hp-ink);font-size:1.25rem;">${escapeHtml(
                form.title
              )}</h2>`
            : ''
        }
        ${
          form.lead
            ? `<p style="font-weight:700;color:var(--hp-ink-secondary);">${escapeHtml(form.lead)}</p>`
            : ''
        }
        ${
          renderedHtml ||
          '<p style="color:var(--hp-ink-muted);">لا يوجد متن مكتوب للمعاينة بعد.</p>'
        }
      `;
      bodyEl.hidden = true;
      previewEl.hidden = false;
      toggleBtn.classList.add('is-accent');
      toggleBtn.innerHTML = `${iconHtml('pen-line', 'hp-icon hp-icon-sm')}<span>العودة للكتابة</span>`;
    } else {
      bodyEl.hidden = false;
      previewEl.hidden = true;
      toggleBtn.classList.remove('is-accent');
      toggleBtn.innerHTML = `${iconHtml('eye', 'hp-icon hp-icon-sm')}<span>معاينة</span>`;
    }
    renderIcons(toggleBtn);
  };

  // ---------------------------------------------------------------------------
  // أدوات التنسيق السريع داخل مربع المتن
  // ---------------------------------------------------------------------------

  const insertBodySyntax = (prefix, suffix = '', placeholder = '') => {
    const bodyEl = container.querySelector('#nb-body');
    if (!(bodyEl instanceof HTMLTextAreaElement)) return;

    if (previewMode) {
      previewMode = false;
      renderPreviewToggleUI();
    }

    const start = bodyEl.selectionStart ?? bodyEl.value.length;
    const end = bodyEl.selectionEnd ?? bodyEl.value.length;
    const selected = bodyEl.value.slice(start, end) || placeholder;

    const before = bodyEl.value.slice(0, start);
    const after = bodyEl.value.slice(end);
    const needsLeadingNewline =
      prefix.startsWith('##') || prefix.startsWith('>') || prefix.startsWith('- ') || prefix.startsWith('![');
    const leadingBreak =
      needsLeadingNewline && before.length > 0 && !before.endsWith('\n') ? '\n' : '';

    const insertion = `${leadingBreak}${prefix}${selected}${suffix}`;
    bodyEl.value = `${before}${insertion}${after}`;
    form.body = bodyEl.value;

    const cursorStart = before.length + leadingBreak.length + prefix.length;
    const cursorEnd = cursorStart + selected.length;
    bodyEl.focus();
    bodyEl.setSelectionRange(cursorStart, cursorEnd);
    scheduleLocalAutosave();
  };

  // ---------------------------------------------------------------------------
  // بناء الهيكل الأساسي للشاشة
  // ---------------------------------------------------------------------------

  const renderSkeleton = () => {
    const sectionOptionsHtml = sections
      .map(
        (sec) =>
          `<option value="${escapeAttr(sec.id)}" ${sec.id === form.sectionId ? 'selected' : ''}>${escapeHtml(
            sec.name
          )}</option>`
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
    const currentStatusMeta = POST_STATUS_META[form.status] || POST_STATUS_META.draft;

    container.innerHTML = `
      <div class="nb-shell">
        <div class="nb-topbar glass-surface-strong">
          <div class="nb-topbar-info">
            <span class="hp-badge ${escapeHtml(currentStatusMeta.badgeClass)}">
              ${iconHtml(currentStatusMeta.icon, 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(form.postId ? currentStatusMeta.label : 'الدفتر المركّز')}</span>
            </span>
            <span class="nb-save-pill" data-nb-save-pill></span>
            <span class="nb-metrics-strip" data-nb-metrics></span>
          </div>

          <div class="nb-topbar-actions">
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-nb-action="toggle-preview">
              ${iconHtml('eye', 'hp-icon hp-icon-sm')}
              <span>معاينة</span>
            </button>
            <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-nb-action="new-blank">
              ${iconHtml('file-plus-2', 'hp-icon hp-icon-sm')}
              <span>مادة جديدة</span>
            </button>
          </div>
        </div>

        ${
          !canPublishDirect
            ? `
              <div class="nb-governance-notice" role="status">
                ${iconHtml('shield-alert', 'hp-icon')}
                <span>
                  ${
                    forceReview
                      ? 'حسابك مضبوط حالياً على وضع «المراجعة الإلزامية»؛ عند إرسال المادة ستنتقل مباشرة إلى غرفة المراجعة للاعتماد.'
                      : 'دورك الحالي لا يتضمن النشر المباشر؛ يمكنك الحفظ كمسودة أو إرسال المادة إلى غرفة المراجعة التحريرية.'
                  }
                </span>
              </div>
            `
            : ''
        }

        ${
          form.contextLabel
            ? `
              <div class="nb-context-banner" role="status">
                <span style="display:inline-flex;align-items:center;gap:7px;">
                  ${iconHtml('link-2', 'hp-icon hp-icon-sm')}
                  <span>${escapeHtml(form.contextLabel)}</span>
                </span>
                ${
                  form.postId
                    ? `<button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-nb-action="open-posts">${iconHtml(
                        'newspaper',
                        'hp-icon hp-icon-sm'
                      )}<span>كل المنشورات</span></button>`
                    : ''
                }
              </div>
            `
            : ''
        }

        <div class="nb-grid">
          <!-- العمود الرئيسي: الكتابة والتنسيق -->
          <div class="nb-main-col">
            <section class="nb-editor-card glass-surface-strong" aria-label="محرر الدفتر المركّز">
              <div class="nb-field-group">
                <div class="nb-label-row">
                  <label class="nb-label" for="nb-title">
                    ${iconHtml('heading', 'hp-icon hp-icon-sm')}
                    <span>العنوان الصحفي</span>
                  </label>
                  <span class="nb-label-hint" data-nb-title-count>${form.title.length} / 180</span>
                </div>
                <textarea
                  id="nb-title"
                  class="nb-title-input"
                  rows="2"
                  maxlength="180"
                  placeholder="اكتب عنواناً صحفياً مباشراً وواضحاً..."
                >${escapeHtml(form.title)}</textarea>
              </div>

              <div class="nb-field-group">
                <div class="nb-label-row">
                  <label class="nb-label" for="nb-lead">
                    ${iconHtml('align-right', 'hp-icon hp-icon-sm')}
                    <span>المقدمة / الملخص (اختياري)</span>
                  </label>
                  <span class="nb-label-hint">تظهر في بطاقة الخبر وروابط المشاركة</span>
                </div>
                <textarea
                  id="nb-lead"
                  class="nb-lead-input"
                  rows="2"
                  maxlength="420"
                  placeholder="فقرة تمهيدية مكثفة تلخص جوهر الخبر..."
                >${escapeHtml(form.lead)}</textarea>
              </div>

              <div class="nb-field-group">
                <div class="nb-label-row">
                  <label class="nb-label" for="nb-body">
                    ${iconHtml('file-text', 'hp-icon hp-icon-sm')}
                    <span>متن الخبر أو التقرير</span>
                  </label>
                </div>

                <div class="nb-toolbar" role="toolbar" aria-label="أدوات التنسيق السريع">
                  <button type="button" class="nb-tool-btn" data-nb-tool="bold" title="نص غامق">
                    ${iconHtml('bold', 'hp-icon hp-icon-sm')}
                  </button>
                  <button type="button" class="nb-tool-btn" data-nb-tool="h2" title="عنوان فرعي">
                    ${iconHtml('heading-2', 'hp-icon hp-icon-sm')}
                    <span>عنوان</span>
                  </button>
                  <button type="button" class="nb-tool-btn" data-nb-tool="quote" title="اقتباس صحفي">
                    ${iconHtml('quote', 'hp-icon hp-icon-sm')}
                    <span>اقتباس</span>
                  </button>
                  <button type="button" class="nb-tool-btn" data-nb-tool="list" title="قائمة نقطية">
                    ${iconHtml('list', 'hp-icon hp-icon-sm')}
                  </button>
                  <span class="nb-tool-sep" aria-hidden="true"></span>
                  <button type="button" class="nb-tool-btn" data-nb-tool="link" title="إدراج رابط موثوق">
                    ${iconHtml('link', 'hp-icon hp-icon-sm')}
                    <span>رابط</span>
                  </button>
                  <button type="button" class="nb-tool-btn is-accent" data-nb-tool="inline-image" title="رفع وإدراج صورة داخل المتن">
                    ${iconHtml('image-plus', 'hp-icon hp-icon-sm')}
                    <span>صورة داخلية</span>
                  </button>
                </div>

                <textarea
                  id="nb-body"
                  class="nb-body-input"
                  placeholder="ابدأ كتابة تفاصيل الخبر هنا... كل سطر جديد يُعرض كفقرة مستقلة، ويمكنك استخدام أزرار التنسيق أعلاه."
                >${escapeHtml(form.body)}</textarea>

                <div class="nb-preview-box" data-nb-preview-box hidden></div>
              </div>
            </section>
          </div>

          <!-- العمود الجانبي: الصورة البارزة، التصنيف، السرية، والنشر -->
          <aside class="nb-side-col" aria-label="إعدادات النشر السريع">
            <!-- 1. بطاقة الصورة البارزة -->
            <section class="nb-card glass-surface-strong">
              <div class="nb-card-head">
                <h2 class="nb-card-title">
                  ${iconHtml('image', 'hp-icon')}
                  <span>الصورة البارزة</span>
                </h2>
                <span class="hp-badge hp-badge-crimson">WebP ذكي</span>
              </div>
              <div data-nb-cover-host></div>
            </section>

            <!-- 2. بطاقة التصنيف والميدان والمصدر والوسوم -->
            <section class="nb-card glass-surface-strong">
              <div class="nb-card-head">
                <h2 class="nb-card-title">
                  ${iconHtml('layers', 'hp-icon')}
                  <span>التصنيف والميدان</span>
                </h2>
              </div>

              <div class="nb-two-cols">
                <div class="nb-field-group">
                  <label class="nb-label" for="nb-section">القسم الرئيسي</label>
                  <select id="nb-section" class="nb-select">${sectionOptionsHtml}</select>
                </div>

                <div class="nb-field-group">
                  <label class="nb-label" for="nb-subcategory">التصنيف الفرعي</label>
                  <select id="nb-subcategory" class="nb-select"></select>
                </div>
              </div>

              <div class="nb-field-group">
                <label class="nb-label" for="nb-governorate">
                  ${iconHtml('map-pin', 'hp-icon hp-icon-sm')}
                  <span>المحافظة اليمنية (نبض الميدان)</span>
                </label>
                <select id="nb-governorate" class="nb-select">${govOptionsHtml}</select>
              </div>

              <div class="nb-field-group">
                <label class="nb-label" for="nb-source">
                  ${iconHtml('radio', 'hp-icon hp-icon-sm')}
                  <span>المصدر التحريري</span>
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

              <div class="nb-field-group">
                <label class="nb-label" for="nb-tag-input">
                  ${iconHtml('hash', 'hp-icon hp-icon-sm')}
                  <span>الوسوم (Tags)</span>
                </label>
                <div class="nb-tag-input-row">
                  <input
                    id="nb-tag-input"
                    type="text"
                    class="nb-input"
                    maxlength="40"
                    placeholder="اكتب وسماً ثم اضغط إضافة"
                  >
                  <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-nb-action="add-tag">
                    ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                    <span>إضافة</span>
                  </button>
                </div>
                <div class="nb-chips-wrap" data-nb-tags-list></div>
              </div>
            </section>

            <!-- 3. بطاقة سرية اسم الكاتب والخيارات التحريرية -->
            <section class="nb-card glass-surface-strong">
              <div class="nb-card-head">
                <h2 class="nb-card-title">
                  ${iconHtml('shield-check', 'hp-icon')}
                  <span>السرية والخيارات التحريرية</span>
                </h2>
              </div>

              <div class="nb-switch-row ${isPersonalAuthor ? 'is-highlighted' : ''}" data-nb-author-row>
                <div class="nb-switch-text">
                  <span class="nb-switch-title">
                    ${iconHtml(isPersonalAuthor ? 'eye' : 'eye-off', 'hp-icon hp-icon-sm')}
                    <span>إظهار اسمي الشخصي للجمهور</span>
                  </span>
                  <span class="nb-switch-desc" data-nb-author-desc>
                    ${
                      isPersonalAuthor
                        ? `سيُعرض الخبر باسمك الشخصي: ${escapeHtml(displayName)}`
                        : `الوضع الافتراضي النشط: يُنشر باسم المؤسسة «${escapeHtml(
                            ORG_INFO.defaultAuthorName
                          )}»`
                    }
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  class="nb-switch"
                  data-nb-switch="author-visibility"
                  aria-checked="${isPersonalAuthor ? 'true' : 'false'}"
                  aria-label="تبديل إظهار الاسم الشخصي على المنشور"
                ></button>
              </div>

              ${
                allowBreaking
                  ? `
                    <div class="nb-switch-row ${form.isBreaking ? 'is-highlighted' : ''}" data-nb-breaking-row>
                      <div class="nb-switch-text">
                        <span class="nb-switch-title">
                          ${iconHtml('zap', 'hp-icon hp-icon-sm')}
                          <span>وسم الخبر كـ «عاجل»</span>
                        </span>
                        <span class="nb-switch-desc">يُبرز الخبر في شريط الأخبار العاجلة بالموقع العام.</span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        class="nb-switch"
                        data-nb-switch="breaking"
                        aria-checked="${form.isBreaking ? 'true' : 'false'}"
                        aria-label="تبديل حالة الخبر العاجل"
                      ></button>
                    </div>
                  `
                  : ''
              }

              ${
                allowAds
                  ? `
                    <div class="nb-switch-row ${form.isSponsored ? 'is-highlighted' : ''}" data-nb-sponsored-row>
                      <div class="nb-switch-text">
                        <span class="nb-switch-title">
                          ${iconHtml('megaphone', 'hp-icon hp-icon-sm')}
                          <span>محتوى برعاية / إعلان ممول</span>
                        </span>
                        <span class="nb-switch-desc">يضيف شارة الرعاية الرسمية واسم الجهة الراعية.</span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        class="nb-switch"
                        data-nb-switch="sponsored"
                        aria-checked="${form.isSponsored ? 'true' : 'false'}"
                        aria-label="تبديل المحتوى الممول"
                      ></button>
                    </div>

                    <div class="nb-field-group" data-nb-sponsor-box ${form.isSponsored ? '' : 'hidden'}>
                      <label class="nb-label" for="nb-sponsor-name">اسم الجهة الراعية</label>
                      <input
                        id="nb-sponsor-name"
                        type="text"
                        class="nb-input"
                        maxlength="120"
                        value="${escapeAttr(form.sponsorName)}"
                        placeholder="أدخل اسم الجهة الراعية أو المعلِنة"
                      >
                    </div>
                  `
                  : ''
              }

              <details class="nb-details" ${form.scheduledFor || form.reviewNote ? 'open' : ''}>
                <summary>
                  <span style="display:inline-flex;align-items:center;gap:7px;">
                    ${iconHtml('calendar-clock', 'hp-icon hp-icon-sm')}
                    <span>الجدولة وملاحظة غرفة المراجعة</span>
                  </span>
                  ${iconHtml('chevron-down', 'hp-icon hp-icon-sm')}
                </summary>
                <div class="nb-details-body">
                  ${
                    canPublishDirect
                      ? `
                        <div class="nb-field-group">
                          <label class="nb-label" for="nb-schedule-at">تاريخ ووقت النشر المجدول</label>
                          <input
                            id="nb-schedule-at"
                            type="datetime-local"
                            class="nb-input"
                            dir="ltr"
                            value="${escapeAttr(form.scheduledFor)}"
                          >
                        </div>
                      `
                      : ''
                  }
                  <div class="nb-field-group">
                    <label class="nb-label" for="nb-review-note">ملاحظة داخلية لغرفة المراجعة (اختياري)</label>
                    <input
                      id="nb-review-note"
                      type="text"
                      class="nb-input"
                      maxlength="300"
                      value="${escapeAttr(form.reviewNote)}"
                      placeholder="ملاحظة للمدقق أو مدير التحرير لا تظهر للجمهور"
                    >
                  </div>
                </div>
              </details>
            </section>

            <!-- 4. بطاقة إجراءات النشر والحفظ السريع -->
            <section class="nb-publish-card glass-surface-strong">
              <div class="nb-publish-actions">
                ${
                  canPublishDirect
                    ? `
                      <button type="button" class="hp-btn hp-btn-primary hp-btn-block" data-nb-submit="published">
                        ${iconHtml('send', 'hp-icon')}
                        <span>${form.status === POST_STATUSES.PUBLISHED ? 'تحديث المنشور الآن' : 'نشر فوري الآن'}</span>
                      </button>
                    `
                    : `
                      <button type="button" class="hp-btn hp-btn-primary hp-btn-block" data-nb-submit="review">
                        ${iconHtml('clipboard-check', 'hp-icon')}
                        <span>إرسال إلى غرفة المراجعة</span>
                      </button>
                    `
                }

                <div class="nb-publish-secondary-row">
                  <button type="button" class="hp-btn hp-btn-soft" data-nb-submit="draft">
                    ${iconHtml('save', 'hp-icon hp-icon-sm')}
                    <span>حفظ كمسودة</span>
                  </button>

                  ${
                    canPublishDirect
                      ? `
                        <button type="button" class="hp-btn hp-btn-ghost" data-nb-submit="scheduled">
                          ${iconHtml('calendar-clock', 'hp-icon hp-icon-sm')}
                          <span>جدولة النشر</span>
                        </button>
                      `
                      : `
                        <button type="button" class="hp-btn hp-btn-ghost" data-nb-action="clear-draft">
                          ${iconHtml('eraser', 'hp-icon hp-icon-sm')}
                          <span>تفريغ الدفتر</span>
                        </button>
                      `
                  }
                </div>
              </div>
            </section>
          </aside>
        </div>

        <!-- مدخلات اختيار الملفات المخفية -->
        <input type="file" id="nb-cover-file" accept="image/*" hidden>
        <input type="file" id="nb-inline-file" accept="image/*" hidden>
      </div>
    `;

    renderIcons(container);
    renderSubcategoriesOptions();
    renderTagsUI();
    renderCoverCardUI();
    updateSavePillUI();
    updateMetricsUI();

    const titleEl = container.querySelector('#nb-title');
    autoResizeTextarea(titleEl);
  };

  renderSkeleton();

  // ---------------------------------------------------------------------------
  // ربط أحداث الكتابة والحقول والرفع والنشر
  // ---------------------------------------------------------------------------

  const handleTagAdd = () => {
    const tagInput = container.querySelector('#nb-tag-input');
    if (!(tagInput instanceof HTMLInputElement)) return;
    const raw = tagInput.value.trim();
    if (!raw) return;

    const merged = normalizeTags([...form.tags, raw]);
    form.tags = merged;
    tagInput.value = '';
    renderTagsUI();
    scheduleLocalAutosave();
  };

  const handleCoverUploadFile = async (file) => {
    if (!file || isUploadingCover) return;
    isUploadingCover = true;
    renderCoverCardUI('جارٍ تجهيز الصورة...');

    try {
      const uploaded = await uploadImageSmart(file, {
        folder: 'posts/covers',
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.84,
        onStage: (_stage, label) => {
          if (!disposed) renderCoverCardUI(label);
        },
      });

      if (disposed) return;

      form.coverImageUrl = uploaded.url;
      form.coverImageKey = uploaded.key;
      form.coverImageSha256 = uploaded.sha256;

      const sizePart = uploaded.size ? formatBytesAr(uploaded.size) : '';
      const dimsPart =
        uploaded.width && uploaded.height ? `${uploaded.width}×${uploaded.height}` : '';
      const dedupePart = uploaded.deduplicated ? 'مرتبطة مسبقاً دون تكرار' : 'مضغوطة WebP';
      form.coverImageMetaText = [dimsPart, sizePart, dedupePart].filter(Boolean).join(' • ');

      showToast(
        uploaded.deduplicated
          ? 'تم ربط الصورة من المخزن فوراً دون استهلاك مساحة إضافية.'
          : 'تم ضغط الصورة ورفعها بنجاح إلى مخزن الوسائط.',
        { type: 'success' }
      );
      scheduleLocalAutosave();
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع الصورة البارزة.', { type: 'error', duration: 6000 });
      }
    } finally {
      isUploadingCover = false;
      if (!disposed) renderCoverCardUI();
    }
  };

  const handleInlineImageUploadFile = async (file) => {
    if (!file || isUploadingInline) return;
    isUploadingInline = true;
    const inlineBtn = container.querySelector('[data-nb-tool="inline-image"]');
    if (inlineBtn instanceof HTMLButtonElement) {
      setButtonBusy(inlineBtn, true, 'جارٍ الرفع...');
    }

    try {
      const uploaded = await uploadImageSmart(file, {
        folder: 'posts/inline',
        maxWidth: 1400,
        maxHeight: 1400,
        quality: 0.84,
      });

      if (disposed) return;

      const caption = await promptModal({
        title: 'تعليق الصورة الداخلية (اختياري)',
        icon: 'image',
        label: 'وصف مختصر يظهر أسفل الصورة',
        placeholder: 'مثال: جانب من التغطية الميدانية في الحجرية',
        multiline: false,
        required: false,
        confirmText: 'إدراج في المتن',
        cancelText: 'إدراج بدون وصف',
      });

      if (disposed) return;
      const safeCap = typeof caption === 'string' ? caption.replace(/[\[\]]/g, '').trim() : '';
      insertBodySyntax(`![${safeCap}](${uploaded.url})`, '\n', '');
      showToast('تم إدراج الصورة داخل متن الخبر.', { type: 'success' });
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع الصورة الداخلية.', { type: 'error', duration: 6000 });
      }
    } finally {
      isUploadingInline = false;
      if (!disposed && inlineBtn instanceof HTMLButtonElement) {
        setButtonBusy(inlineBtn, false);
      }
    }
  };

  const handleSubmit = async (targetStatus, triggerBtn) => {
    if (isUploadingCover || isUploadingInline) {
      showToast('انتظر لحظات حتى يكتمل رفع الصورة الجارية أولاً.', { type: 'warning' });
      return;
    }

    if (targetStatus === POST_STATUSES.SCHEDULED && !form.scheduledFor) {
      const detailsEl = container.querySelector('.nb-details');
      if (detailsEl) detailsEl.setAttribute('open', '');
      const schedInput = container.querySelector('#nb-schedule-at');
      if (schedInput instanceof HTMLInputElement) schedInput.focus();
      showToast('حدّد تاريخ ووقت النشر المجدول أولاً من خانة الجدولة.', { type: 'warning' });
      return;
    }

    const busyLabels = {
      [POST_STATUSES.PUBLISHED]: 'جارٍ النشر...',
      [POST_STATUSES.REVIEW]: 'جارٍ الإرسال...',
      [POST_STATUSES.SCHEDULED]: 'جارٍ الجدولة...',
      [POST_STATUSES.DRAFT]: 'جارٍ الحفظ...',
    };

    if (triggerBtn instanceof HTMLButtonElement) {
      setButtonBusy(triggerBtn, true, busyLabels[targetStatus] || 'جارٍ الحفظ...');
    }

    saveStateTone = 'saving';
    saveStateLabel = 'جارٍ الحفظ السحابي...';
    updateSavePillUI();

    try {
      const result = await savePost(
        {
          ...form,
          scheduledFor: form.scheduledFor ? new Date(form.scheduledFor) : null,
        },
        {
          postId: form.postId,
          requestedStatus: targetStatus,
        }
      );

      if (disposed) return;

      // تنظيف المسودة المحلية السابقة وتحديث معرّف المادة
      removeLocalDraft(localDraftKey);
      form.postId = result.id;
      form.status = result.status;
      localDraftKey = getLocalDraftKey(currentUid, form.postId);

      isDirty = false;
      markUnsavedChanges(false);

      if (result.downgradedToReview) {
        saveStateTone = 'saved';
        saveStateLabel = 'أُرسلت للمراجعة';
        showToast(
          'تم حفظ المادة وإرسالها تلقائياً إلى غرفة المراجعة وفق إعدادات صلاحياتك.',
          { type: 'info', duration: 5500 }
        );
      } else if (result.status === POST_STATUSES.PUBLISHED) {
        saveStateTone = 'saved';
        saveStateLabel = 'منشور على المنصة';
        showToast(
          `تم نشر المادة بنجاح باسم «${result.publicAuthorName}».`,
          { type: 'success', duration: 4800 }
        );
      } else if (result.status === POST_STATUSES.SCHEDULED) {
        saveStateTone = 'saved';
        saveStateLabel = 'مجدول للنشر';
        showToast('تمت جدولة المادة بنجاح في موعدها المحدد.', { type: 'success', duration: 4500 });
      } else if (result.status === POST_STATUSES.REVIEW) {
        saveStateTone = 'saved';
        saveStateLabel = 'قيد المراجعة';
        showToast('تم إرسال المادة إلى غرفة المراجعة التحريرية.', {
          type: 'success',
          duration: 4500,
        });
      } else {
        saveStateTone = 'saved';
        saveStateLabel = 'مسودة محفوظة سحابياً';
        showToast('تم حفظ المسودة بنجاح في قاعدة البيانات.', { type: 'success', duration: 3600 });
      }

      updateSavePillUI();
    } catch (err) {
      if (disposed) return;
      saveStateTone = 'dirty';
      saveStateLabel = 'تعذّر الحفظ السحابي';
      updateSavePillUI();
      showToast(err?.message || 'حدث خطأ أثناء حفظ المادة.', { type: 'error', duration: 6000 });
    } finally {
      if (!disposed && triggerBtn instanceof HTMLButtonElement) {
        setButtonBusy(triggerBtn, false);
      }
    }
  };

  // مستمعو الإدخال النصي
  const onInput = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    if (target.id === 'nb-title' && target instanceof HTMLTextAreaElement) {
      form.title = target.value;
      autoResizeTextarea(target);
      const counter = container.querySelector('[data-nb-title-count]');
      if (counter) counter.textContent = `${form.title.length} / 180`;
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-lead' && target instanceof HTMLTextAreaElement) {
      form.lead = target.value;
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-body' && target instanceof HTMLTextAreaElement) {
      form.body = target.value;
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-source' && target instanceof HTMLInputElement) {
      form.sourceLabel = target.value;
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-sponsor-name' && target instanceof HTMLInputElement) {
      form.sponsorName = target.value;
      scheduleLocalAutosave();
      return;
    }

    if (target.id === 'nb-review-note' && target instanceof HTMLInputElement) {
      form.reviewNote = target.value;
      scheduleLocalAutosave();
    }
  };

  const onChange = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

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

    if (target.id === 'nb-schedule-at' && target instanceof HTMLInputElement) {
      form.scheduledFor = target.value;
      scheduleLocalAutosave();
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
    }
  };

  const onKeydown = (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.id === 'nb-tag-input' && event.key === 'Enter') {
      event.preventDefault();
      handleTagAdd();
    }
  };

  const onClick = async (event) => {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl) return;

    // 1) أزرار شريط التنسيق السريع
    const toolBtn = targetEl.closest('[data-nb-tool]');
    if (toolBtn instanceof HTMLButtonElement) {
      const tool = toolBtn.getAttribute('data-nb-tool');
      if (tool === 'bold') insertBodySyntax('**', '**', 'نص مهم');
      else if (tool === 'h2') insertBodySyntax('## ', '', 'عنوان فرعي');
      else if (tool === 'quote') insertBodySyntax('> ', '', 'تصريح أو اقتباس صحفي');
      else if (tool === 'list') insertBodySyntax('- ', '', 'نقطة رئيسية');
      else if (tool === 'link') {
        const url = await promptModal({
          title: 'إدراج رابط داخل المتن',
          icon: 'link',
          label: 'الرابط الكامل (يبدأ بـ https://)',
          placeholder: 'https://hujariyapress.rawi-ye.com/...',
          multiline: false,
          required: true,
          confirmText: 'إدراج الرابط',
          cancelText: 'إلغاء',
        });
        if (url && /^https?:\/\//i.test(url.trim())) {
          insertBodySyntax('[', `](${url.trim()})`, 'نص الرابط');
        } else if (url) {
          showToast('يجب أن يبدأ الرابط بـ https:// أو http://.', { type: 'warning' });
        }
      } else if (tool === 'inline-image') {
        const inlineInput = container.querySelector('#nb-inline-file');
        if (inlineInput instanceof HTMLInputElement) inlineInput.click();
      }
      return;
    }

    // 2) رقائق المصادر السريعة
    const sourceChip = targetEl.closest('[data-nb-source-chip]');
    if (sourceChip instanceof HTMLButtonElement) {
      const srcVal = sourceChip.getAttribute('data-nb-source-chip') || '';
      form.sourceLabel = srcVal;
      const sourceInput = container.querySelector('#nb-source');
      if (sourceInput instanceof HTMLInputElement) sourceInput.value = srcVal;
      scheduleLocalAutosave();
      return;
    }

    // 3) حذف وسم
    const removeTagBtn = targetEl.closest('[data-nb-remove-tag]');
    if (removeTagBtn instanceof HTMLButtonElement) {
      const idx = Number.parseInt(removeTagBtn.getAttribute('data-nb-remove-tag') || '-1', 10);
      if (idx >= 0 && idx < form.tags.length) {
        form.tags.splice(idx, 1);
        renderTagsUI();
        scheduleLocalAutosave();
      }
      return;
    }

    // 4) مفاتيح التبديل الزجاجية (سرية الكاتب، عاجل، رعاية)
    const switchBtn = targetEl.closest('[data-nb-switch]');
    if (switchBtn instanceof HTMLButtonElement) {
      const kind = switchBtn.getAttribute('data-nb-switch');

      if (kind === 'author-visibility') {
        const currentlyPersonal = form.authorVisibility === AUTHOR_VISIBILITY.PERSONAL;
        if (!currentlyPersonal) {
          // سياسة السرية المشدّدة: تأكيد زجاجي إلزامي قبل إظهار اسم الصحفي الشخصي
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
            ? `سيُعرض الخبر باسمك الشخصي: ${displayName}`
            : `الوضع الافتراضي النشط: يُنشر باسم المؤسسة «${ORG_INFO.defaultAuthorName}»`;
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

      if (kind === 'sponsored') {
        form.isSponsored = !form.isSponsored;
        switchBtn.setAttribute('aria-checked', form.isSponsored ? 'true' : 'false');
        const row = container.querySelector('[data-nb-sponsored-row]');
        const box = container.querySelector('[data-nb-sponsor-box]');
        if (row) row.classList.toggle('is-highlighted', form.isSponsored);
        if (box) box.hidden = !form.isSponsored;
        scheduleLocalAutosave();
        return;
      }
    }

    // 5) أزرار الحفظ والنشر
    const submitBtn = targetEl.closest('[data-nb-submit]');
    if (submitBtn instanceof HTMLButtonElement) {
      const requested = submitBtn.getAttribute('data-nb-submit') || POST_STATUSES.DRAFT;
      await handleSubmit(requested, submitBtn);
      return;
    }

    // 6) إجراءات الدفتر الأخرى
    const actionBtn = targetEl.closest('[data-nb-action]');
    if (actionBtn instanceof HTMLButtonElement) {
      const action = actionBtn.getAttribute('data-nb-action');

      if (action === 'toggle-preview') {
        previewMode = !previewMode;
        renderPreviewToggleUI();
        return;
      }

      if (action === 'pick-cover') {
        const coverInput = container.querySelector('#nb-cover-file');
        if (coverInput instanceof HTMLInputElement) coverInput.click();
        return;
      }

      if (action === 'remove-cover') {
        form.coverImageUrl = '';
        form.coverImageKey = '';
        form.coverImageSha256 = '';
        form.coverImageCaption = '';
        form.coverImageMetaText = '';
        renderCoverCardUI();
        scheduleLocalAutosave();
        return;
      }

      if (action === 'add-tag') {
        handleTagAdd();
        return;
      }

      if (action === 'open-posts') {
        await navigateTo('posts');
        return;
      }

      if (action === 'new-blank' || action === 'clear-draft') {
        if (hasAnyContent(form)) {
          const ok = await confirmModal({
            title: 'بدء مادة جديدة فارغة',
            icon: 'file-plus-2',
            tone: 'warning',
            message: 'هل تريد تفريغ الدفتر والبدء بمادة جديدة؟ سيتم حذف المسودة المحلية الحالية على هذا الجهاز.',
            confirmText: 'تفريغ والبدء من جديد',
            cancelText: 'إلغاء',
          });
          if (!ok || disposed) return;
        }

        removeLocalDraft(localDraftKey);
        Object.assign(form, createEmptyFormState(sections));
        localDraftKey = getLocalDraftKey(currentUid, '');
        previewMode = false;
        isDirty = false;
        markUnsavedChanges(false);
        saveStateTone = 'idle';
        saveStateLabel = 'مسودة جديدة';
        renderSkeleton();
        showToast('تم تجهيز دفتر جديد فارغ.', { type: 'info' });
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('keydown', onKeydown);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    if (autosaveTimer) window.clearTimeout(autosaveTimer);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('keydown', onKeydown);
    container.removeEventListener('click', onClick);
  };
}

export default renderNotebookView;

// === END OF js/views/notebook/notebook.js ===
