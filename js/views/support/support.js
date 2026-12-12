// =============================================================================
// شاشة «مركز الدعم الفني وتذاكر الأعطال» — استوديو حجرية برس (Hujariya Press)
// متوافقة مع قواعد Firestore: support_tickets + replies
// يرى الصحفي تذاكره فقط ويرى المطور تذاكر الكادر بالكامل + ردود لحظية معزولة
// هوية نهارية زجاجية عصرية (One UI + Liquid Glass) — صفر إيموجي — Lucide فقط
// =============================================================================

import { openDiagnostics } from '../../core/diagnostics.js';
import { createSmartSearchIndex } from '../../core/smart-search.js';
import { getState, isDeveloper } from '../../core/state.js';
import {
  confirmModal,
  escapeAttr,
  escapeHtml,
  formatRelativeTimeAr,
  iconHtml,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_STATUS_META,
  addSupportTicketReply,
  createSupportTicket,
  deleteSupportTicket,
  subscribeSupportReplies,
  subscribeSupportTickets,
  updateSupportTicketStatus,
} from '../../services/system-service.js';

const PRIORITY_META = Object.freeze({
  normal: { label: 'أولوية عادية', badgeClass: 'is-neutral' },
  high: { label: 'أولوية مرتفعة', badgeClass: 'is-warn' },
  critical: { label: 'عطل عاجل وحرج', badgeClass: 'is-danger' },
});

const STATUS_BADGE_CLASS = Object.freeze({
  open: 'is-info',
  in_progress: 'is-warn',
  resolved: 'is-success',
  closed: 'is-neutral',
});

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

function getCategoryMeta(catId) {
  return (
    SUPPORT_CATEGORIES.find((c) => c.id === catId) ||
    SUPPORT_CATEGORIES[SUPPORT_CATEGORIES.length - 1]
  );
}

function getStatusMeta(statusId) {
  return SUPPORT_STATUS_META[statusId] || SUPPORT_STATUS_META.open;
}

function getPriorityMeta(priorityId) {
  return PRIORITY_META[priorityId] || PRIORITY_META.normal;
}

function createEmptyTicketDraft() {
  return {
    subject: '',
    category: 'bug',
    priority: 'normal',
    description: '',
  };
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «مركز الدعم الفني»
// =============================================================================

export async function renderSupportView(container, params = {}) {
  if (!container) return () => {};
  ensureSystemStylesheet();

  const initState = getState();
  const isDev = isDeveloper(initState);

  let disposed = false;
  let isLoadingTickets = true;
  let loadError = '';
  let tickets = [];

  let activeTab = 'all'; // all | open | in_progress | done
  let searchQuery = '';
  let selectedTicketId = String(params?.ticketId || params?.id || '').trim();
  let mountedTicketId = '';
  let currentMode = ''; // 'list' | 'detail'
  let savedScrollY = 0;
  let busyKey = '';

  // خيط ردود التذكرة المفتوحة
  let replies = [];
  let isLoadingReplies = false;
  let unsubReplies = null;
  let replyDraftText = '';

  // ورقة فتح تذكرة جديدة
  let sheetOpen = false;
  let ticketDraft = createEmptyTicketDraft();

  const searchIndex = createSmartSearchIndex([], {
    fields: [
      { key: 'subject', weight: 3.8 },
      { key: 'description', weight: 2.5 },
      { key: 'createdByName', weight: 2.0 },
      { key: 'categoryLabel', weight: 1.8 },
    ],
  });

  const getSelectedTicket = () =>
    selectedTicketId ? tickets.find((t) => t.id === selectedTicketId) || null : null;

  const detachRepliesListener = () => {
    if (typeof unsubReplies === 'function') {
      try {
        unsubReplies();
      } catch {
        // تجاهل
      }
      unsubReplies = null;
    }
  };

  const attachRepliesListener = (ticketId) => {
    detachRepliesListener();
    replies = [];
    if (!ticketId) return;

    isLoadingReplies = true;
    renderRepliesThreadOnly();

    unsubReplies = subscribeSupportReplies(ticketId, {
      onData: (list) => {
        if (disposed || selectedTicketId !== ticketId) return;
        isLoadingReplies = false;
        replies = list;
        renderRepliesThreadOnly();
      },
      onError: () => {
        if (disposed || selectedTicketId !== ticketId) return;
        isLoadingReplies = false;
        replies = [];
        renderRepliesThreadOnly();
      },
    });
  };

  // ===========================================================================
  // 3. قائمة التذاكر (List Mode)
  // ===========================================================================

  const computeCounts = () => {
    const c = { all: tickets.length, open: 0, in_progress: 0, done: 0 };
    for (const t of tickets) {
      if (t.status === 'open') c.open += 1;
      else if (t.status === 'in_progress') c.in_progress += 1;
      else c.done += 1;
    }
    return c;
  };

  const getFilteredTickets = () => {
    const base = searchQuery.trim() ? searchIndex.search(searchQuery) : tickets;
    if (activeTab === 'open') return base.filter((t) => t.status === 'open');
    if (activeTab === 'in_progress') return base.filter((t) => t.status === 'in_progress');
    if (activeTab === 'done') {
      return base.filter((t) => t.status === 'resolved' || t.status === 'closed');
    }
    return base;
  };

  const buildTicketCardHtml = (ticket) => {
    const cat = getCategoryMeta(ticket.category);
    const st = getStatusMeta(ticket.status);
    const pr = getPriorityMeta(ticket.priority);
    const stBadgeCls = STATUS_BADGE_CLASS[ticket.status] || 'is-neutral';
    const timeLabel = formatRelativeTimeAr(ticket.lastReplyAt || ticket.createdAt) || 'الآن';

    return `
      <article
        class="sys-ticket-card"
        data-sup-open="${escapeAttr(ticket.id)}"
        role="button"
        tabindex="0"
      >
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="sys-badge ${stBadgeCls}">
              ${iconHtml(st.icon, 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(st.label)}</span>
            </span>
            <span class="sys-badge">
              ${iconHtml(cat.icon, 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(cat.label)}</span>
            </span>
            ${
              ticket.priority !== 'normal'
                ? `<span class="sys-badge ${pr.badgeClass}">${escapeHtml(pr.label)}</span>`
                : ''
            }
          </div>
          <span style="font-size:0.72rem;font-weight:700;color:var(--hp-ink-muted);">
            ${escapeHtml(timeLabel)}
          </span>
        </div>

        <h3 class="sys-note-title">${escapeHtml(ticket.subject)}</h3>
        <p class="sys-note-body" style="-webkit-line-clamp:3;">${escapeHtml(ticket.description)}</p>

        <div class="sys-note-foot">
          <span>
            ${isDev ? `المُرسِل: ${escapeHtml(ticket.createdByName)}` : 'متابعة مباشرة مع المطور'}
            ${ticket.deviceInfo ? ` • ${escapeHtml(ticket.deviceInfo)}` : ''}
          </span>
          <span style="font-weight:800;color:var(--hp-crimson);display:inline-flex;align-items:center;gap:4px;">
            <span>فتح التذكرة</span>
            ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
          </span>
        </div>
      </article>
    `;
  };

  const renderListBodyOnly = () => {
    const tabsHost = container.querySelector('[data-sup-tabs-host]');
    const listHost = container.querySelector('[data-sup-list-host]');
    const clearBtn = container.querySelector('[data-sup-action="clear-search"]');
    if (!listHost) return;

    if (clearBtn instanceof HTMLElement) clearBtn.hidden = !searchQuery;

    const counts = computeCounts();
    if (tabsHost) {
      const tabs = [
        { id: 'all', label: 'الكل', count: counts.all },
        { id: 'open', label: 'مفتوحة', count: counts.open },
        { id: 'in_progress', label: 'قيد المعالجة', count: counts.in_progress },
        { id: 'done', label: 'تم الحل والمغلقة', count: counts.done },
      ];
      tabsHost.innerHTML = tabs
        .map(
          (t) => `
            <button
              type="button"
              role="tab"
              class="sys-tab ${activeTab === t.id ? 'is-active' : ''}"
              data-sup-tab="${escapeAttr(t.id)}"
              aria-selected="${activeTab === t.id ? 'true' : 'false'}"
            >
              <span>${escapeHtml(t.label)}</span>
              <span class="sys-tab-count">${t.count}</span>
            </button>
          `
        )
        .join('');
    }

    if (isLoadingTickets) {
      listHost.innerHTML = `
        <div class="sys-list">
          <div class="sys-skeleton" style="height:124px;"></div>
          <div class="sys-skeleton" style="height:124px;"></div>
        </div>
      `;
      return;
    }

    if (loadError) {
      listHost.innerHTML = `
        <div class="sys-empty">
          <span class="sys-empty-icon">${iconHtml('wifi-off', 'hp-icon hp-icon-lg')}</span>
          <h3>تعذّر تحميل تذاكر الدعم الفني</h3>
          <p>${escapeHtml(loadError)}</p>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    const filtered = getFilteredTickets();
    if (filtered.length === 0) {
      const hasFilter = Boolean(searchQuery.trim() || activeTab !== 'all');
      listHost.innerHTML = `
        <div class="sys-empty">
          <span class="sys-empty-icon">${iconHtml(
            hasFilter ? 'search-x' : 'life-buoy',
            'hp-icon hp-icon-lg'
          )}</span>
          <h3>${
            hasFilter
              ? 'لا توجد تذاكر مطابقة للتصفية'
              : isDev
              ? 'لا توجد تذاكر دعم مفتوحة من الكادر حالياً'
              : 'لم ترسل أي تذاكر دعم فني بعد'
          }</h3>
          <p>${
            hasFilter
              ? 'جرّب مسح عبارة البحث أو اختيار تبويب «الكل».'
              : 'أبلغ عن أي عطل تقني أو مشكلة رفع أو اقتراح تطوير وسيتابعه مطور المنصة معك هنا مباشرة.'
          }</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${
              hasFilter
                ? `<button type="button" class="sys-btn is-sm is-soft" data-sup-action="reset-filters">${iconHtml(
                    'rotate-ccw',
                    'hp-icon hp-icon-sm'
                  )}<span>عرض الكل</span></button>`
                : ''
            }
            <button type="button" class="sys-btn is-sm is-primary" data-sup-action="open-create">
              ${iconHtml('plus', 'hp-icon hp-icon-sm')}
              <span>فتح تذكرة جديدة</span>
            </button>
          </div>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    listHost.innerHTML = `<div class="sys-list">${filtered
      .map(buildTicketCardHtml)
      .join('')}</div>`;
    renderIcons(listHost);
  };

  const renderListShell = () => {
    currentMode = 'list';
    mountedTicketId = '';
    detachRepliesListener();

    container.innerHTML = `
      <div class="sys-page">
        <section class="sys-hero">
          <div class="sys-hero-top">
            <div class="sys-hero-title-wrap">
              <h1 class="sys-hero-title">
                <span class="sys-hero-icon">${iconHtml('life-buoy', 'hp-icon')}</span>
                <span>مركز الدعم الفني وتذاكر الأعطال</span>
              </h1>
              <p class="sys-hero-sub">
                ${
                  isDev
                    ? 'متابعة بلاغات وأعطال واقتراحات جميع أعضاء الكادر والرد عليها مباشرة.'
                    : 'أرسل بلاغاً فنياً أو اقتراحاً لمطور المنصة وتابع حالة المعالجة لحظياً.'
                }
              </p>
            </div>

            <div class="sys-hero-actions">
              <button type="button" class="sys-btn is-sm is-soft" data-sup-action="diagnostics">
                ${iconHtml('stethoscope', 'hp-icon hp-icon-sm')}
                <span>الفاحص</span>
              </button>
              <button type="button" class="sys-btn is-primary" data-sup-action="open-create">
                ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                <span>تذكرة جديدة</span>
              </button>
            </div>
          </div>

          <div class="sys-search-wrap">
            <span class="sys-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
            <input
              id="sup-search"
              type="search"
              class="sys-search-input"
              value="${escapeAttr(searchQuery)}"
              placeholder="ابحث بعنوان التذكرة، نوع العطل أو اسم المُبلّغ..."
              autocomplete="off"
            >
            <button
              type="button"
              class="sys-search-clear"
              data-sup-action="clear-search"
              aria-label="مسح البحث"
              ${searchQuery ? '' : 'hidden'}
            >
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="sys-tabs" role="tablist" data-sup-tabs-host></div>
        </section>

        <div data-sup-list-host></div>
        <div class="sys-sheet-backdrop" data-sup-sheet-backdrop hidden></div>
      </div>
    `;

    renderIcons(container);
    renderListBodyOnly();
    renderCreateSheetOnly();
  };

  // ===========================================================================
  // 4. تفاصيل التذكرة وخيوط الردود (Detail Mode — تحديث جزئي معزول)
  // ===========================================================================

  const renderTicketHeaderAndBody = (ticket) => {
    const host = container.querySelector('[data-sup-detail-head]');
    if (!host || !ticket) return;

    const cat = getCategoryMeta(ticket.category);
    const st = getStatusMeta(ticket.status);
    const pr = getPriorityMeta(ticket.priority);
    const stBadgeCls = STATUS_BADGE_CLASS[ticket.status] || 'is-neutral';
    const isClosed = ticket.status === 'closed';
    const isResolved = ticket.status === 'resolved';

    host.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <button type="button" class="sys-btn is-sm is-soft" data-sup-detail="back">
          ${iconHtml('arrow-right', 'hp-icon hp-icon-sm')}
          <span>العودة للتذاكر</span>
        </button>

        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          ${
            isDev
              ? `
                <select id="sup-status-select" class="sys-select" style="width:auto;min-height:36px;padding:4px 10px;font-size:0.78rem;border-radius:14px;">
                  ${Object.entries(SUPPORT_STATUS_META)
                    .map(
                      ([key, meta]) =>
                        `<option value="${escapeAttr(key)}" ${
                          ticket.status === key ? 'selected' : ''
                        }>${escapeHtml(meta.label)}</option>`
                    )
                    .join('')}
                </select>
                <button type="button" class="sys-icon-btn is-danger" data-sup-detail="delete" title="حذف التذكرة نهائياً">
                  ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                </button>
              `
              : `
                ${
                  !isClosed && !isResolved
                    ? `<button type="button" class="sys-btn is-sm is-soft" data-sup-set-status="resolved">${iconHtml(
                        'check-circle-2',
                        'hp-icon hp-icon-sm'
                      )}<span>تم الحل</span></button>`
                    : `<button type="button" class="sys-btn is-sm" data-sup-set-status="open">${iconHtml(
                        'rotate-ccw',
                        'hp-icon hp-icon-sm'
                      )}<span>إعادة فتح</span></button>`
                }
              `
          }
        </div>
      </div>

      <section class="sys-panel">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span class="sys-badge ${stBadgeCls}">
            ${iconHtml(st.icon, 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(st.label)}</span>
          </span>
          <span class="sys-badge">
            ${iconHtml(cat.icon, 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(cat.label)}</span>
          </span>
          <span class="sys-badge ${pr.badgeClass}">${escapeHtml(pr.label)}</span>
        </div>

        <h1 class="sys-hero-title" style="font-size:1.12rem;">${escapeHtml(ticket.subject)}</h1>
        <p class="sys-reply-body">${escapeHtml(ticket.description)}</p>

        <div class="sys-note-foot" style="border-top:1px solid rgba(225,29,72,0.09);padding-top:9px;">
          <span>المُرسِل: ${escapeHtml(ticket.createdByName)}</span>
          <span>
            ${escapeHtml(formatRelativeTimeAr(ticket.createdAt) || 'الآن')}
            ${ticket.deviceInfo ? ` • ${escapeHtml(ticket.deviceInfo)}` : ''}
          </span>
        </div>
      </section>
    `;

    renderIcons(host);
  };

  const renderRepliesThreadOnly = () => {
    const host = container.querySelector('[data-sup-replies-host]');
    if (!host) return;

    if (isLoadingReplies) {
      host.innerHTML = '<div class="sys-skeleton" style="height:82px;"></div>';
      return;
    }

    if (replies.length === 0) {
      host.innerHTML = `
        <div class="sys-empty" style="padding:24px 14px;">
          <span class="sys-empty-icon">${iconHtml('message-square', 'hp-icon')}</span>
          <h3>لا توجد ردود على هذه التذكرة بعد</h3>
          <p>يمكنك إضافة توضيح إضافي بالأسفل، وسيصلك رد مطور المنصة هنا فور المراجعة.</p>
        </div>
      `;
      renderIcons(host);
      return;
    }

    host.innerHTML = `
      <div class="sys-thread">
        ${replies
          .map(
            (r) => `
              <article class="sys-reply-bubble ${r.isDeveloperReply ? 'is-dev' : ''}">
                <div class="sys-reply-head">
                  <span style="display:inline-flex;align-items:center;gap:6px;">
                    <span>${escapeHtml(r.senderName)}</span>
                    ${
                      r.isDeveloperReply
                        ? '<span class="sys-badge">رد المطور</span>'
                        : ''
                    }
                  </span>
                  <span style="font-weight:700;color:var(--hp-ink-muted);">
                    ${escapeHtml(formatRelativeTimeAr(r.createdAt) || 'الآن')}
                  </span>
                </div>
                <p class="sys-reply-body">${escapeHtml(r.body)}</p>
              </article>
            `
          )
          .join('')}
      </div>
    `;
    renderIcons(host);
  };

  const renderDetailView = (ticket) => {
    currentMode = 'detail';

    if (!ticket) {
      if (isLoadingTickets) {
        container.innerHTML = `
          <div class="sys-page">
            <div class="sys-skeleton" style="height:140px;"></div>
            <div class="sys-skeleton" style="height:100px;"></div>
          </div>
        `;
        return;
      }
      selectedTicketId = '';
      renderListShell();
      return;
    }

    if (mountedTicketId === ticket.id && container.querySelector('[data-sup-detail-head]')) {
      renderTicketHeaderAndBody(ticket);
      return;
    }

    mountedTicketId = ticket.id;
    replyDraftText = '';

    container.innerHTML = `
      <div class="sys-page">
        <div style="display:flex;flex-direction:column;gap:12px;" data-sup-detail-head></div>

        <section class="sys-panel">
          <div class="sys-panel-head">
            <h2 class="sys-panel-title">
              ${iconHtml('messages-square', 'hp-icon hp-icon-sm')}
              <span>سجل الردود والمتابعة</span>
            </h2>
          </div>
          <div data-sup-replies-host></div>
        </section>

        <section class="sys-panel">
          <div class="sys-field">
            <label class="sys-label" for="sup-reply-input">إضافة رد أو تحديث على التذكرة</label>
            <textarea
              id="sup-reply-input"
              class="sys-textarea"
              rows="3"
              placeholder="${
                isDev
                  ? 'اكتب الرد التقني أو خطوات الحل للعضو...'
                  : 'أضف تفاصيل إضافية تساعد المطور في حل المشكلة...'
              }"
            ></textarea>
          </div>
          <div style="display:flex;justify-content:flex-end;">
            <button type="button" class="sys-btn is-primary" data-sup-detail="send-reply">
              ${iconHtml('send', 'hp-icon hp-icon-sm')}
              <span>إرسال الرد</span>
            </button>
          </div>
        </section>
      </div>
    `;

    renderIcons(container);
    renderTicketHeaderAndBody(ticket);
    attachRepliesListener(ticket.id);
  };

  // ===========================================================================
  // 5. ورقة فتح تذكرة دعم جديدة (One UI Bottom Sheet)
  // ===========================================================================

  const renderCreateSheetOnly = () => {
    const backdrop = container.querySelector('[data-sup-sheet-backdrop]');
    if (!backdrop) return;

    backdrop.hidden = !sheetOpen;
    if (!sheetOpen) {
      backdrop.innerHTML = '';
      return;
    }

    backdrop.innerHTML = `
      <div class="sys-sheet" role="dialog" aria-modal="true">
        <div class="sys-sheet-handle" aria-hidden="true"></div>
        <div class="sys-sheet-head">
          <span class="sys-sheet-title">
            ${iconHtml('life-buoy', 'hp-icon hp-icon-sm')}
            <span>فتح تذكرة دعم فني جديدة</span>
          </span>
          <button type="button" class="sys-icon-btn" data-sup-sheet-close aria-label="إغلاق">
            ${iconHtml('x', 'hp-icon hp-icon-sm')}
          </button>
        </div>

        <div class="sys-sheet-body">
          <div class="sys-field">
            <label class="sys-label" for="sup-c-subject">عنوان المشكلة أو الاقتراح *</label>
            <input
              id="sup-c-subject"
              type="text"
              class="sys-input"
              maxlength="140"
              value="${escapeAttr(ticketDraft.subject)}"
              placeholder="مثال: تعذّر رفع صورة غلاف في الدفتر الأبيض"
            >
          </div>

          <div class="sys-two-cols">
            <div class="sys-field">
              <label class="sys-label" for="sup-c-cat">التصنيف</label>
              <select id="sup-c-cat" class="sys-select">
                ${SUPPORT_CATEGORIES.map(
                  (c) =>
                    `<option value="${escapeAttr(c.id)}" ${
                      ticketDraft.category === c.id ? 'selected' : ''
                    }>${escapeHtml(c.label)}</option>`
                ).join('')}
              </select>
            </div>

            <div class="sys-field">
              <label class="sys-label" for="sup-c-priority">درجة الأهمية</label>
              <select id="sup-c-priority" class="sys-select">
                <option value="normal" ${
                  ticketDraft.priority === 'normal' ? 'selected' : ''
                }>عادية</option>
                <option value="high" ${
                  ticketDraft.priority === 'high' ? 'selected' : ''
                }>مرتفعة</option>
                <option value="critical" ${
                  ticketDraft.priority === 'critical' ? 'selected' : ''
                }>عاجل وحرج (يعطّل العمل)</option>
              </select>
            </div>
          </div>

          <div class="sys-field">
            <label class="sys-label" for="sup-c-desc">وصف تفصيلي لما حدث *</label>
            <textarea
              id="sup-c-desc"
              class="sys-textarea"
              rows="5"
              placeholder="اذكر الشاشة التي كنت فيها، ماذا ضغطت، وأي رسالة خطأ ظهرت لك..."
            >${escapeHtml(ticketDraft.description)}</textarea>
            <span class="sys-hint">تُرفق أبعاد ومعلومات جهازك تلقائياً مع التذكرة لتسريع التشخيص.</span>
          </div>
        </div>

        <div class="sys-sheet-foot">
          <button type="button" class="sys-btn is-sm" data-sup-sheet-close>إلغاء</button>
          <button type="button" class="sys-btn is-sm is-primary" data-sup-create-submit ${
            busyKey === 'create' ? 'disabled' : ''
          }>
            ${iconHtml('send', 'hp-icon hp-icon-sm')}
            <span>إرسال التذكرة</span>
          </button>
        </div>
      </div>
    `;
    renderIcons(backdrop);
  };

  // ===========================================================================
  // 6. الرسم المبدئي والاشتراك اللحظي في التذاكر
  // ===========================================================================

  if (selectedTicketId) renderDetailView(null);
  else renderListShell();

  const unsubTickets = subscribeSupportTickets({
    onData: (list) => {
      if (disposed) return;
      isLoadingTickets = false;
      loadError = '';
      tickets = list;
      searchIndex.updateItems(
        list.map((t) => ({
          ...t,
          categoryLabel: getCategoryMeta(t.category).label,
        }))
      );

      if (selectedTicketId) {
        const cur = getSelectedTicket();
        if (cur) renderDetailView(cur);
        else {
          selectedTicketId = '';
          renderListShell();
        }
      } else {
        renderListBodyOnly();
      }
    },
    onError: (err) => {
      if (disposed) return;
      isLoadingTickets = false;
      loadError = err?.message || 'تعذّر جلب تذاكر الدعم من السحابة.';
      if (selectedTicketId) {
        selectedTicketId = '';
        renderListShell();
      } else {
        renderListBodyOnly();
      }
    },
  });

  // ===========================================================================
  // 7. ربط الأحداث (الإدخال، تغيير الحالة، والنقر)
  // ===========================================================================

  const onInput = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.id === 'sup-search' && t instanceof HTMLInputElement) {
      searchQuery = t.value;
      renderListBodyOnly();
    } else if (t.id === 'sup-c-subject' && t instanceof HTMLInputElement) {
      ticketDraft.subject = t.value;
    } else if (t.id === 'sup-c-desc' && t instanceof HTMLTextAreaElement) {
      ticketDraft.description = t.value;
    } else if (t.id === 'sup-reply-input' && t instanceof HTMLTextAreaElement) {
      replyDraftText = t.value;
    }
  };

  const onChange = async (event) => {
    const t = event.target;
    if (!(t instanceof HTMLSelectElement)) return;

    if (t.id === 'sup-c-cat') {
      ticketDraft.category = t.value;
    } else if (t.id === 'sup-c-priority') {
      ticketDraft.priority = t.value;
    } else if (t.id === 'sup-status-select' && selectedTicketId) {
      try {
        await updateSupportTicketStatus(selectedTicketId, t.value);
        showToast(`تم تحديث حالة التذكرة إلى «${getStatusMeta(t.value).label}».`, {
          type: 'success',
        });
      } catch (err) {
        showToast(err?.message || 'تعذّر تحديث الحالة.', { type: 'error' });
      }
    }
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    // 1) إغلاق ورقة إنشاء تذكرة
    if (el.hasAttribute('data-sup-sheet-backdrop') || el.closest('[data-sup-sheet-close]')) {
      sheetOpen = false;
      renderCreateSheetOnly();
      return;
    }

    // 2) فتح تذكرة
    const openCard = el.closest('[data-sup-open]');
    if (openCard instanceof HTMLElement) {
      const tid = openCard.getAttribute('data-sup-open') || '';
      const found = tickets.find((t) => t.id === tid);
      if (found) {
        savedScrollY = window.scrollY || 0;
        selectedTicketId = found.id;
        window.scrollTo(0, 0);
        renderDetailView(found);
      }
      return;
    }

    // 3) تبويبات وأزرار القائمة
    const tabBtn = el.closest('[data-sup-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const next = tabBtn.getAttribute('data-sup-tab') || 'all';
      if (next !== activeTab) {
        activeTab = next;
        renderListBodyOnly();
      }
      return;
    }

    const actBtn = el.closest('[data-sup-action]');
    if (actBtn instanceof HTMLButtonElement) {
      const act = actBtn.getAttribute('data-sup-action');
      if (act === 'open-create') {
        ticketDraft = createEmptyTicketDraft();
        sheetOpen = true;
        renderCreateSheetOnly();
      } else if (act === 'diagnostics') {
        openDiagnostics();
      } else if (act === 'clear-search') {
        searchQuery = '';
        const inp = container.querySelector('#sup-search');
        if (inp instanceof HTMLInputElement) {
          inp.value = '';
          inp.focus();
        }
        renderListBodyOnly();
      } else if (act === 'reset-filters') {
        searchQuery = '';
        activeTab = 'all';
        const inp = container.querySelector('#sup-search');
        if (inp instanceof HTMLInputElement) inp.value = '';
        renderListBodyOnly();
      }
      return;
    }

    // 4) إرسال تذكرة جديدة
    const createSubmit = el.closest('[data-sup-create-submit]');
    if (createSubmit instanceof HTMLButtonElement) {
      if (busyKey) return;
      busyKey = 'create';
      setButtonBusy(createSubmit, true, 'جارٍ الإرسال...');
      try {
        const res = await createSupportTicket(ticketDraft);
        if (!disposed) {
          sheetOpen = false;
          renderCreateSheetOnly();
          showToast('تم إرسال تذكرة الدعم الفني بنجاح.', { type: 'success' });
          if (res.id) selectedTicketId = res.id;
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر إرسال التذكرة.', { type: 'error' });
        }
      } finally {
        busyKey = '';
        if (!disposed) setButtonBusy(createSubmit, false);
      }
      return;
    }

    // 5) تغيير حالة التذكرة لصاحب التذكرة
    const statusBtn = el.closest('[data-sup-set-status]');
    if (statusBtn instanceof HTMLButtonElement && selectedTicketId) {
      const nextSt = statusBtn.getAttribute('data-sup-set-status') || 'open';
      try {
        await updateSupportTicketStatus(selectedTicketId, nextSt);
        showToast(`تم تحديث حالة التذكرة إلى «${getStatusMeta(nextSt).label}».`, {
          type: 'success',
        });
      } catch (err) {
        showToast(err?.message || 'تعذّر تحديث الحالة.', { type: 'error' });
      }
      return;
    }

    // 6) إجراءات شاشة التفاصيل (رجوع / إرسال رد / حذف)
    const detailBtn = el.closest('[data-sup-detail]');
    if (detailBtn instanceof HTMLButtonElement) {
      const op = detailBtn.getAttribute('data-sup-detail');
      if (op === 'back') {
        selectedTicketId = '';
        mountedTicketId = '';
        detachRepliesListener();
        renderListShell();
        window.requestAnimationFrame(() => window.scrollTo(0, savedScrollY));
      } else if (op === 'send-reply' && selectedTicketId) {
        if (busyKey) return;
        const body = replyDraftText.trim();
        if (!body) {
          showToast('اكتب نص الرد أولاً.', { type: 'warning' });
          return;
        }
        busyKey = 'reply';
        setButtonBusy(detailBtn, true, 'جارٍ الإرسال...');
        try {
          await addSupportTicketReply(selectedTicketId, body);
          if (!disposed) {
            replyDraftText = '';
            const inp = container.querySelector('#sup-reply-input');
            if (inp instanceof HTMLTextAreaElement) inp.value = '';
            showToast('تم إرسال الرد بنجاح.', { type: 'success' });
          }
        } catch (err) {
          if (!disposed) {
            showToast(err?.message || 'تعذّر إرسال الرد.', { type: 'error' });
          }
        } finally {
          busyKey = '';
          if (!disposed) setButtonBusy(detailBtn, false);
        }
      } else if (op === 'delete' && selectedTicketId && isDev) {
        const cur = getSelectedTicket();
        const ok = await confirmModal({
          title: 'حذف تذكرة الدعم نهائياً',
          icon: 'trash-2',
          tone: 'danger',
          message: `سيتم حذف تذكرة «${cur?.subject || ''}» نهائياً. هل أنت متأكد؟`,
          confirmText: 'حذف نهائي',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        try {
          await deleteSupportTicket(selectedTicketId);
          showToast('تم حذف التذكرة.', { type: 'info' });
          selectedTicketId = '';
          mountedTicketId = '';
          detachRepliesListener();
          renderListShell();
        } catch (err) {
          showToast(err?.message || 'تعذّر حذف التذكرة.', { type: 'error' });
        }
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    detachRepliesListener();
    if (typeof unsubTickets === 'function') unsubTickets();
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderSupportView;

// === END OF js/views/support/support.js ===
