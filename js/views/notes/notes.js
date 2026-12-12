// =============================================================================
// شاشة «دفتر الملاحظات الشخصي السحابي» — استوديو حجرية برس (Hujariya Press)
// خاصة تماماً بصاحب الحساب (staff/{uid}/notes) + مزامنة لحظية عبر كل الأجهزة
// تلوين بـ 5 درجات + تثبيت + وسوم + بحث ذكي + تحويل مباشر إلى خبر في الدفتر الأبيض
// هوية نهارية زجاجية عصرية (One UI + Liquid Glass) — صفر إيموجي — Lucide فقط
// =============================================================================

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
  NOTE_COLORS,
  deleteMyNote,
  saveMyNote,
  subscribeMyNotes,
  toggleMyNotePin,
} from '../../services/system-service.js';

// =============================================================================
// 1. تحميل التنسيقات وأدوات مساعدة
// =============================================================================

function ensureSystemStylesheet() {
  if (document.getElementById('hp-system-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-system-css';
  link.rel = 'stylesheet';
  link.href = './css/system.css';
  document.head.appendChild(link);
}

function getNoteColorClass(colorId) {
  if (colorId === 'white') return 'is-white';
  if (colorId === 'amber') return 'is-amber';
  if (colorId === 'mint') return 'is-mint';
  if (colorId === 'sky') return 'is-sky';
  return '';
}

function countArabicWords(text = '') {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

function createEmptyNoteDraft() {
  return {
    id: '',
    title: '',
    content: '',
    color: 'rose',
    isPinned: false,
    tagsText: '',
  };
}

function createDraftFromNote(note) {
  return {
    id: String(note.id || ''),
    title: String(note.title || ''),
    content: String(note.content || ''),
    color: String(note.color || 'rose'),
    isPinned: Boolean(note.isPinned),
    tagsText: Array.isArray(note.tags) ? note.tags.join('، ') : '',
  };
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «ملاحظاتي الشخصية»
// =============================================================================

export async function renderNotesView(container) {
  if (!container) return () => {};
  ensureSystemStylesheet();

  let disposed = false;
  let isLoading = true;
  let loadError = '';
  let notes = [];

  let activeFilter = 'all'; // 'all' | 'pinned' | 'tag:<name>'
  let searchQuery = '';
  let busyKey = '';

  let sheetOpen = false;
  let draft = createEmptyNoteDraft();

  const searchIndex = createSmartSearchIndex([], {
    fields: [
      { key: 'title', weight: 3.8 },
      { key: 'content', weight: 2.6 },
      { key: 'tagsText', weight: 2.4 },
    ],
    pinnedKey: 'isPinned',
  });

  const collectTopTags = () => {
    const freq = new Map();
    for (const n of notes) {
      for (const tag of n.tags || []) {
        const clean = String(tag || '').trim();
        if (!clean) continue;
        freq.set(clean, (freq.get(clean) || 0) + 1);
      }
    }
    return Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([tag, count]) => ({ tag, count }));
  };

  const getFilteredNotes = () => {
    const base = searchQuery.trim() ? searchIndex.search(searchQuery) : notes;
    if (activeFilter === 'pinned') {
      return base.filter((n) => n.isPinned);
    }
    if (activeFilter.startsWith('tag:')) {
      const targetTag = activeFilter.slice(4);
      return base.filter((n) => Array.isArray(n.tags) && n.tags.includes(targetTag));
    }
    return base;
  };

  // ===========================================================================
  // 3. تحويل الملاحظة مباشرة إلى مسودة خبر في الدفتر الأبيض
  // ===========================================================================

  const sendNoteToNotebook = async (noteData) => {
    const title = String(noteData?.title || '').trim();
    const content = String(noteData?.content || '').trim();
    if (!title && !content) {
      showToast('الملاحظة فارغة ولا تحتوي على نص لتحويله.', { type: 'warning' });
      return;
    }

    const payload = {
      title,
      body: content,
      content,
      text: content,
      contextLabel: 'ملاحظة محوّلة من دفتر الملاحظات الشخصي',
    };

    if (typeof appState.setModuleHandoff === 'function') {
      appState.setModuleHandoff('notebook', payload);
    } else if (typeof appState.pushModuleHandoff === 'function') {
      appState.pushModuleHandoff('notebook', payload);
    }

    showToast('تم تحويل الملاحظة إلى الدفتر الأبيض بنجاح.', { type: 'success' });
    await navigateTo('notebook');
  };

  // ===========================================================================
  // 4. رسم قائمة الملاحظات والتبويبات (تحديث جزئي دون فقدان تركيز البحث)
  // ===========================================================================

  const buildNoteCardHtml = (note) => {
    const colorCls = getNoteColorClass(note.color);
    const timeLabel = formatRelativeTimeAr(note.updatedAt || note.createdAt) || 'الآن';
    const tags = Array.isArray(note.tags) ? note.tags.slice(0, 4) : [];

    return `
      <article
        class="sys-note-card ${colorCls}"
        data-nt-open="${escapeAttr(note.id)}"
        role="button"
        tabindex="0"
      >
        <div class="sys-note-head">
          <h3 class="sys-note-title">${escapeHtml(note.title || 'ملاحظة بدون عنوان')}</h3>
          <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
            <button
              type="button"
              class="sys-icon-btn ${note.isPinned ? 'is-on' : ''}"
              data-nt-pin="${escapeAttr(note.id)}"
              title="${note.isPinned ? 'إلغاء التثبيت' : 'تثبيت بالأعلى'}"
              aria-label="تثبيت الملاحظة"
            >
              ${iconHtml('pin', 'hp-icon hp-icon-sm')}
            </button>
          </div>
        </div>

        ${
          note.content
            ? `<p class="sys-note-body">${escapeHtml(note.content)}</p>`
            : ''
        }

        ${
          tags.length > 0
            ? `
              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                ${tags
                  .map(
                    (tag) =>
                      `<span class="sys-badge is-neutral">#${escapeHtml(tag)}</span>`
                  )
                  .join('')}
              </div>
            `
            : ''
        }

        <div class="sys-note-foot">
          <span>${escapeHtml(timeLabel)}</span>

          <div style="display:flex;align-items:center;gap:5px;">
            <button
              type="button"
              class="sys-btn is-sm is-soft"
              data-nt-to-notebook="${escapeAttr(note.id)}"
              title="تحويل إلى مسودة خبر في الدفتر الأبيض"
            >
              ${iconHtml('pen-tool', 'hp-icon hp-icon-sm')}
              <span>للدفتر</span>
            </button>
            <button
              type="button"
              class="sys-icon-btn"
              data-nt-copy="${escapeAttr(note.id)}"
              title="نسخ النص"
              aria-label="نسخ النص"
            >
              ${iconHtml('copy', 'hp-icon hp-icon-sm')}
            </button>
            <button
              type="button"
              class="sys-icon-btn is-danger"
              data-nt-del="${escapeAttr(note.id)}"
              title="حذف الملاحظة"
              aria-label="حذف الملاحظة"
            >
              ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
            </button>
          </div>
        </div>
      </article>
    `;
  };

  const renderBodyOnly = () => {
    const tabsHost = container.querySelector('[data-nt-tabs-host]');
    const listHost = container.querySelector('[data-nt-list-host]');
    const clearBtn = container.querySelector('[data-nt-action="clear-search"]');
    if (!listHost) return;

    if (clearBtn instanceof HTMLElement) clearBtn.hidden = !searchQuery;

    const pinnedCount = notes.filter((n) => n.isPinned).length;
    const topTags = collectTopTags();

    // التحقق من أن الوسم المصفّى لا يزال موجوداً
    if (
      activeFilter.startsWith('tag:') &&
      !topTags.some((t) => `tag:${t.tag}` === activeFilter)
    ) {
      activeFilter = 'all';
    }

    if (tabsHost) {
      const tabs = [
        { id: 'all', label: 'الكل', count: notes.length },
        { id: 'pinned', label: 'مثبّت', count: pinnedCount },
        ...topTags.map((t) => ({
          id: `tag:${t.tag}`,
          label: `#${t.tag}`,
          count: t.count,
        })),
      ];

      tabsHost.innerHTML = tabs
        .map(
          (t) => `
            <button
              type="button"
              role="tab"
              class="sys-tab ${activeFilter === t.id ? 'is-active' : ''}"
              data-nt-filter="${escapeAttr(t.id)}"
              aria-selected="${activeFilter === t.id ? 'true' : 'false'}"
            >
              <span>${escapeHtml(t.label)}</span>
              <span class="sys-tab-count">${t.count}</span>
            </button>
          `
        )
        .join('');
    }

    if (isLoading) {
      listHost.innerHTML = `
        <div class="sys-notes-grid">
          <div class="sys-skeleton" style="height:132px;"></div>
          <div class="sys-skeleton" style="height:132px;"></div>
        </div>
      `;
      return;
    }

    if (loadError) {
      listHost.innerHTML = `
        <div class="sys-empty">
          <span class="sys-empty-icon">${iconHtml('wifi-off', 'hp-icon hp-icon-lg')}</span>
          <h3>تعذّر تحميل ملاحظاتك السحابية</h3>
          <p>${escapeHtml(loadError)}</p>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    const filtered = getFilteredNotes();
    if (filtered.length === 0) {
      const hasFilter = Boolean(searchQuery.trim() || activeFilter !== 'all');
      listHost.innerHTML = `
        <div class="sys-empty">
          <span class="sys-empty-icon">${iconHtml(
            hasFilter ? 'search-x' : 'sticky-note',
            'hp-icon hp-icon-lg'
          )}</span>
          <h3>${hasFilter ? 'لا توجد ملاحظات مطابقة' : 'دفتر ملاحظاتك الشخصي فارغ'}</h3>
          <p>${
            hasFilter
              ? 'جرّب مسح عبارة البحث أو اختيار تبويب «الكل».'
              : 'دوّن هنا أفكارك السريعة، أرقام المصادر، أو مسودات الأخبار — محفوظة سحابياً ولا يراها أحد غيرك.'
          }</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${
              hasFilter
                ? `<button type="button" class="sys-btn is-sm is-soft" data-nt-action="reset-filters">${iconHtml(
                    'rotate-ccw',
                    'hp-icon hp-icon-sm'
                  )}<span>عرض الكل</span></button>`
                : ''
            }
            <button type="button" class="sys-btn is-sm is-primary" data-nt-action="open-new">
              ${iconHtml('plus', 'hp-icon hp-icon-sm')}
              <span>ملاحظة جديدة</span>
            </button>
          </div>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    listHost.innerHTML = `<div class="sys-notes-grid">${filtered
      .map(buildNoteCardHtml)
      .join('')}</div>`;
    renderIcons(listHost);
  };

  // ===========================================================================
  // 5. ورقة إنشاء وتحرير الملاحظة (One UI Bottom Sheet)
  // ===========================================================================

  const renderSheetOnly = () => {
    const backdrop = container.querySelector('[data-nt-sheet-backdrop]');
    if (!backdrop) return;

    backdrop.hidden = !sheetOpen;
    if (!sheetOpen) {
      backdrop.innerHTML = '';
      return;
    }

    const isEditing = Boolean(draft.id);
    const wordsCount = countArabicWords(draft.content);

    backdrop.innerHTML = `
      <div class="sys-sheet" role="dialog" aria-modal="true">
        <div class="sys-sheet-handle" aria-hidden="true"></div>
        <div class="sys-sheet-head">
          <span class="sys-sheet-title">
            ${iconHtml(isEditing ? 'pen-line' : 'sticky-note', 'hp-icon hp-icon-sm')}
            <span>${isEditing ? 'تعديل الملاحظة' : 'ملاحظة شخصية جديدة'}</span>
          </span>
          <div style="display:flex;align-items:center;gap:6px;">
            <button
              type="button"
              class="sys-icon-btn ${draft.isPinned ? 'is-on' : ''}"
              data-nt-draft-pin
              title="${draft.isPinned ? 'مثبّتة' : 'تثبيت الملاحظة'}"
              aria-label="تثبيت الملاحظة"
            >
              ${iconHtml('pin', 'hp-icon hp-icon-sm')}
            </button>
            <button type="button" class="sys-icon-btn" data-nt-sheet-close aria-label="إغلاق">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>
        </div>

        <div class="sys-sheet-body">
          <div class="sys-field">
            <label class="sys-label" for="nt-d-title">عنوان الملاحظة</label>
            <input
              id="nt-d-title"
              type="text"
              class="sys-input"
              maxlength="120"
              value="${escapeAttr(draft.title)}"
              placeholder="مثال: نقاط تقرير طريق التربة"
            >
          </div>

          <div class="sys-field">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <label class="sys-label" for="nt-d-content">المحتوى *</label>
              <span class="sys-hint" data-nt-word-count>${wordsCount} كلمة</span>
            </div>
            <textarea
              id="nt-d-content"
              class="sys-textarea"
              rows="6"
              placeholder="اكتب ملاحظاتك، تصريحات المصادر، أو مسودتك السريعة..."
            >${escapeHtml(draft.content)}</textarea>
          </div>

          <div class="sys-field">
            <label class="sys-label" for="nt-d-tags">وسوم للتنظيم (افصل بفاصلة — اختياري)</label>
            <input
              id="nt-d-tags"
              type="text"
              class="sys-input"
              maxlength="140"
              value="${escapeAttr(draft.tagsText)}"
              placeholder="مثال: مصادر، ميداني، تحقيق"
            >
          </div>

          <div class="sys-field">
            <span class="sys-label">لون بطاقة الملاحظة</span>
            <div class="sys-color-dots">
              ${NOTE_COLORS.map(
                (c) => `
                  <button
                    type="button"
                    class="sys-color-dot ${draft.color === c.id ? 'is-active' : ''}"
                    style="background:${escapeAttr(c.bg)};border-color:${escapeAttr(
                  draft.color === c.id ? '#e11d48' : c.border
                )};"
                    data-nt-draft-color="${escapeAttr(c.id)}"
                    title="${escapeAttr(c.label)}"
                    aria-label="${escapeAttr(c.label)}"
                  ></button>
                `
              ).join('')}
            </div>
          </div>
        </div>

        <div class="sys-sheet-foot" style="justify-content:space-between;flex-wrap:wrap;">
          <div style="display:flex;gap:6px;">
            ${
              isEditing
                ? `
                  <button type="button" class="sys-btn is-sm is-danger" data-nt-sheet-op="delete">
                    ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                    <span>حذف</span>
                  </button>
                `
                : ''
            }
            <button type="button" class="sys-btn is-sm is-soft" data-nt-sheet-op="to-notebook">
              ${iconHtml('pen-tool', 'hp-icon hp-icon-sm')}
              <span>تحويل للدفتر</span>
            </button>
          </div>

          <div style="display:flex;gap:7px;">
            <button type="button" class="sys-btn is-sm" data-nt-sheet-close>إلغاء</button>
            <button type="button" class="sys-btn is-sm is-primary" data-nt-sheet-op="save" ${
              busyKey === 'save' ? 'disabled' : ''
            }>
              ${iconHtml('check', 'hp-icon hp-icon-sm')}
              <span>${isEditing ? 'حفظ التعديلات' : 'حفظ الملاحظة'}</span>
            </button>
          </div>
        </div>
      </div>
    `;
    renderIcons(backdrop);
  };

  // ===========================================================================
  // 6. بناء الهيكل العام والاشتراك اللحظي في الملاحظات
  // ===========================================================================

  container.innerHTML = `
    <div class="sys-page">
      <section class="sys-hero">
        <div class="sys-hero-top">
          <div class="sys-hero-title-wrap">
            <h1 class="sys-hero-title">
              <span class="sys-hero-icon">${iconHtml('sticky-note', 'hp-icon')}</span>
              <span>ملاحظاتي الشخصية</span>
            </h1>
            <p class="sys-hero-sub">
              مساحتك السحابية الخاصة لتدوين الخيوط الصحفية والمسودات السريعة — لا يطّلع عليها أحد غيرك.
            </p>
          </div>

          <div class="sys-hero-actions">
            <button type="button" class="sys-btn is-primary" data-nt-action="open-new">
              ${iconHtml('plus', 'hp-icon hp-icon-sm')}
              <span>ملاحظة جديدة</span>
            </button>
          </div>
        </div>

        <div class="sys-search-wrap">
          <span class="sys-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
          <input
            id="nt-search"
            type="search"
            class="sys-search-input"
            value="${escapeAttr(searchQuery)}"
            placeholder="بحث ذكي في عناوين ومحتوى ووسوم ملاحظاتك..."
            autocomplete="off"
          >
          <button
            type="button"
            class="sys-search-clear"
            data-nt-action="clear-search"
            aria-label="مسح البحث"
            hidden
          >
            ${iconHtml('x', 'hp-icon hp-icon-sm')}
          </button>
        </div>

        <div class="sys-tabs" role="tablist" data-nt-tabs-host></div>
      </section>

      <div data-nt-list-host></div>
      <div class="sys-sheet-backdrop" data-nt-sheet-backdrop hidden></div>
    </div>
  `;

  renderIcons(container);
  renderBodyOnly();

  const unsubNotes = subscribeMyNotes({
    onData: (list) => {
      if (disposed) return;
      isLoading = false;
      loadError = '';
      notes = list;
      searchIndex.updateItems(
        list.map((n) => ({
          ...n,
          tagsText: Array.isArray(n.tags) ? n.tags.join(' ') : '',
        }))
      );
      renderBodyOnly();
    },
    onError: (err) => {
      if (disposed) return;
      isLoading = false;
      loadError = err?.message || 'تعذّر جلب ملاحظاتك من السحابة.';
      renderBodyOnly();
    },
  });

  // ===========================================================================
  // 7. ربط الأحداث والإجراءات
  // ===========================================================================

  const confirmAndDeleteNote = async (noteId) => {
    const item = notes.find((n) => n.id === noteId);
    const label = item?.title || 'هذه الملاحظة';
    const ok = await confirmModal({
      title: 'حذف الملاحظة نهائياً',
      icon: 'trash-2',
      tone: 'danger',
      message: `سيتم حذف «${label}» من ملاحظاتك الشخصية نهائياً. هل أنت متأكد؟`,
      confirmText: 'حذف نهائي',
      cancelText: 'إلغاء',
    });
    if (!ok || disposed) return false;

    try {
      await deleteMyNote(noteId);
      showToast('تم حذف الملاحظة.', { type: 'info' });
      return true;
    } catch (err) {
      showToast(err?.message || 'تعذّر حذف الملاحظة.', { type: 'error' });
      return false;
    }
  };

  const onInput = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.id === 'nt-search' && t instanceof HTMLInputElement) {
      searchQuery = t.value;
      renderBodyOnly();
    } else if (t.id === 'nt-d-title' && t instanceof HTMLInputElement) {
      draft.title = t.value;
    } else if (t.id === 'nt-d-content' && t instanceof HTMLTextAreaElement) {
      draft.content = t.value;
      const wc = container.querySelector('[data-nt-word-count]');
      if (wc) wc.textContent = `${countArabicWords(t.value)} كلمة`;
    } else if (t.id === 'nt-d-tags' && t instanceof HTMLInputElement) {
      draft.tagsText = t.value;
    }
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    // 1) إغلاق الورقة السفلية
    if (el.hasAttribute('data-nt-sheet-backdrop') || el.closest('[data-nt-sheet-close]')) {
      sheetOpen = false;
      renderSheetOnly();
      return;
    }

    // 2) تبويبات التصفية
    const filterBtn = el.closest('[data-nt-filter]');
    if (filterBtn instanceof HTMLButtonElement) {
      const next = filterBtn.getAttribute('data-nt-filter') || 'all';
      if (next !== activeFilter) {
        activeFilter = next;
        renderBodyOnly();
      }
      return;
    }

    // 3) أزرار الترويسة
    const actBtn = el.closest('[data-nt-action]');
    if (actBtn instanceof HTMLButtonElement) {
      const act = actBtn.getAttribute('data-nt-action');
      if (act === 'open-new') {
        draft = createEmptyNoteDraft();
        sheetOpen = true;
        renderSheetOnly();
      } else if (act === 'clear-search') {
        searchQuery = '';
        const inp = container.querySelector('#nt-search');
        if (inp instanceof HTMLInputElement) {
          inp.value = '';
          inp.focus();
        }
        renderBodyOnly();
      } else if (act === 'reset-filters') {
        searchQuery = '';
        activeFilter = 'all';
        const inp = container.querySelector('#nt-search');
        if (inp instanceof HTMLInputElement) inp.value = '';
        renderBodyOnly();
      }
      return;
    }

    // 4) إجراءات سريعة على بطاقات الملاحظات (قبل فتح البطاقة)
    const pinBtn = el.closest('[data-nt-pin]');
    if (pinBtn instanceof HTMLButtonElement) {
      event.stopPropagation();
      const nid = pinBtn.getAttribute('data-nt-pin') || '';
      const found = notes.find((n) => n.id === nid);
      if (!found) return;
      try {
        await toggleMyNotePin(nid, !found.isPinned);
      } catch (err) {
        showToast(err?.message || 'تعذّر تحديث التثبيت.', { type: 'error' });
      }
      return;
    }

    const toNbBtn = el.closest('[data-nt-to-notebook]');
    if (toNbBtn instanceof HTMLButtonElement) {
      event.stopPropagation();
      const nid = toNbBtn.getAttribute('data-nt-to-notebook') || '';
      const found = notes.find((n) => n.id === nid);
      if (found) await sendNoteToNotebook(found);
      return;
    }

    const copyBtn = el.closest('[data-nt-copy]');
    if (copyBtn instanceof HTMLButtonElement) {
      event.stopPropagation();
      const nid = copyBtn.getAttribute('data-nt-copy') || '';
      const found = notes.find((n) => n.id === nid);
      if (found) {
        const text = [found.title, found.content].filter(Boolean).join('\n\n');
        await copyToClipboard(text, 'تم نسخ نص الملاحظة.');
      }
      return;
    }

    const delBtn = el.closest('[data-nt-del]');
    if (delBtn instanceof HTMLButtonElement) {
      event.stopPropagation();
      const nid = delBtn.getAttribute('data-nt-del') || '';
      if (nid) await confirmAndDeleteNote(nid);
      return;
    }

    const openCard = el.closest('[data-nt-open]');
    if (openCard instanceof HTMLElement) {
      const nid = openCard.getAttribute('data-nt-open') || '';
      const found = notes.find((n) => n.id === nid);
      if (found) {
        draft = createDraftFromNote(found);
        sheetOpen = true;
        renderSheetOnly();
      }
      return;
    }

    // 5) أدوات ورقة تحرير الملاحظة
    if (el.closest('[data-nt-draft-pin]')) {
      draft.isPinned = !draft.isPinned;
      renderSheetOnly();
      return;
    }

    const colorDot = el.closest('[data-nt-draft-color]');
    if (colorDot instanceof HTMLButtonElement) {
      draft.color = colorDot.getAttribute('data-nt-draft-color') || 'rose';
      renderSheetOnly();
      return;
    }

    const sheetOpBtn = el.closest('[data-nt-sheet-op]');
    if (sheetOpBtn instanceof HTMLButtonElement) {
      const op = sheetOpBtn.getAttribute('data-nt-sheet-op');

      if (op === 'to-notebook') {
        await sendNoteToNotebook(draft);
      } else if (op === 'delete' && draft.id) {
        const deleted = await confirmAndDeleteNote(draft.id);
        if (deleted && !disposed) {
          sheetOpen = false;
          renderSheetOnly();
        }
      } else if (op === 'save') {
        if (busyKey) return;
        busyKey = 'save';
        setButtonBusy(sheetOpBtn, true, 'جارٍ الحفظ...');
        try {
          await saveMyNote(
            {
              title: draft.title,
              content: draft.content,
              color: draft.color,
              isPinned: draft.isPinned,
              tags: draft.tagsText,
            },
            { noteId: draft.id }
          );
          if (!disposed) {
            sheetOpen = false;
            renderSheetOnly();
            showToast(draft.id ? 'تم تحديث الملاحظة سحابياً.' : 'تم حفظ الملاحظة في السحابة.', {
              type: 'success',
            });
          }
        } catch (err) {
          if (!disposed) {
            showToast(err?.message || 'تعذّر حفظ الملاحظة.', { type: 'error' });
          }
        } finally {
          busyKey = '';
          if (!disposed) setButtonBusy(sheetOpBtn, false);
        }
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    if (typeof unsubNotes === 'function') unsubNotes();
    container.removeEventListener('input', onInput);
    container.removeEventListener('click', onClick);
  };
}

export default renderNotesView;

// === END OF js/views/notes/notes.js ===
