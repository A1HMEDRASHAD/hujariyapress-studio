// =============================================================================
// شاشة «مركز الإشعارات والتعاميم الإدارية وإشعارات الهاتف» — استوديو حجرية برس
// هوية نهارية زجاجية عصرية (One UI + Liquid Glass) + تحكم كامل بإشعارات الهاتف VAPID
// مزامنة لحظية للتعاميم + توثيق القراءة (read_receipts) + ربط مباشر بأقسام الاستوديو
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import { STUDIO_ROUTES } from '../../config/constants.js';
import { navigateTo } from '../../core/router.js';
import { createSmartSearchIndex } from '../../core/smart-search.js';
import * as appState from '../../core/state.js';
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
  ANNOUNCEMENT_PRIORITIES,
  ANNOUNCEMENT_PRIORITY_META,
  canManageAnnouncements,
  createAnnouncement,
  deleteAnnouncementById,
  disablePhonePushNotifications,
  enablePhonePushNotifications,
  getPhonePushStatus,
  markAnnouncementAsRead,
  sendLocalTestPhoneNotification,
  subscribeAnnouncements,
} from '../../services/comms-service.js';

const TARGET_ROUTE_OPTIONS = Object.freeze([
  { id: '', label: '— بدون ربط بقسم محدّد —' },
  { id: 'posts', label: 'المنشورات وغرفة المراجعة' },
  { id: 'live', label: 'التغطيات الحية المباشرة' },
  { id: 'dossiers', label: 'ملفات القضايا الحية' },
  { id: 'notebook', label: 'الدفتر الأبيض (كتابة خبر)' },
  { id: 'designer', label: 'استوديو مونتاج الصور' },
  { id: 'chat', label: 'المراسلات السرية' },
  { id: 'staff', label: 'إدارة الكادر والصلاحيات' },
]);

// =============================================================================
// 1. تحميل التنسيقات والأدوات المساعدة
// =============================================================================

function ensureCommsStylesheet() {
  if (document.getElementById('hp-comms-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-comms-css';
  link.rel = 'stylesheet';
  link.href = './css/comms.css';
  document.head.appendChild(link);
}

function getPriorityMeta(priority) {
  return ANNOUNCEMENT_PRIORITY_META[priority] || ANNOUNCEMENT_PRIORITY_META.normal;
}

function resolveRouteLabel(routeId) {
  if (!routeId) return '';
  if (STUDIO_ROUTES?.[routeId]?.title) return STUDIO_ROUTES[routeId].title;
  const found = TARGET_ROUTE_OPTIONS.find((r) => r.id === routeId);
  return found ? found.label : routeId;
}

function createEmptyAnnouncementDraft() {
  return {
    title: '',
    body: '',
    priority: ANNOUNCEMENT_PRIORITIES.NORMAL,
    targetRoute: '',
    isPinned: false,
  };
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «مركز الإشعارات والتعاميم»
// =============================================================================

export async function renderNotificationsView(container) {
  if (!container) return () => {};
  ensureCommsStylesheet();

  let disposed = false;
  let isLoadingAlerts = true;
  let loadError = '';
  let alerts = [];
  let activeTab = 'all'; // all | unread | urgent | pinned
  let searchQuery = '';
  let busyKey = '';

  // حالة إشعارات الهاتف (Web Push / VAPID)
  let pushStatus = {
    supported: false,
    pushManagerSupported: false,
    permission: 'default',
    vapidPublicKey: '',
    hasActiveSubscription: false,
    endpoint: '',
  };
  let isCheckingPush = true;

  // حالة ورقة نشر تعميم جديد
  let sheetOpen = false;
  let draft = createEmptyAnnouncementDraft();

  const canManage = canManageAnnouncements(appState.getState());

  const searchIndex = createSmartSearchIndex([], {
    fields: [
      { key: 'title', weight: 3.8 },
      { key: 'body', weight: 2.5 },
      { key: 'createdByName', weight: 1.6 },
    ],
    pinnedKey: 'isPinned',
  });

  const syncUnreadCounterInState = () => {
    const unreadCount = alerts.filter((a) => !a.isRead).length;
    if (appState.getState().ui?.unreadAlertsCount !== unreadCount) {
      appState.updateSection('ui', { unreadAlertsCount: unreadCount });
    }
  };

  const computeCounts = () => {
    const c = { all: alerts.length, unread: 0, urgent: 0, pinned: 0 };
    for (const a of alerts) {
      if (!a.isRead) c.unread += 1;
      if (
        a.priority === ANNOUNCEMENT_PRIORITIES.URGENT ||
        a.priority === ANNOUNCEMENT_PRIORITIES.IMPORTANT
      ) {
        c.urgent += 1;
      }
      if (a.isPinned) c.pinned += 1;
    }
    return c;
  };

  const getFilteredAlerts = () => {
    const base = searchQuery.trim() ? searchIndex.search(searchQuery) : alerts;
    if (activeTab === 'unread') return base.filter((a) => !a.isRead);
    if (activeTab === 'urgent') {
      return base.filter(
        (a) =>
          a.priority === ANNOUNCEMENT_PRIORITIES.URGENT ||
          a.priority === ANNOUNCEMENT_PRIORITIES.IMPORTANT
      );
    }
    if (activeTab === 'pinned') return base.filter((a) => a.isPinned);
    return base;
  };

  const refreshPushStatus = async () => {
    isCheckingPush = true;
    renderPushCardOnly();
    try {
      const status = await getPhonePushStatus();
      if (!disposed) pushStatus = status;
    } catch {
      // تجاهل
    } finally {
      isCheckingPush = false;
      if (!disposed) renderPushCardOnly();
    }
  };

  // ===========================================================================
  // 3. رسم بطاقة إشعارات الهاتف (Web Push / VAPID)
  // ===========================================================================

  const renderPushCardOnly = () => {
    const host = container.querySelector('[data-ntf-push-host]');
    if (!host) return;

    if (isCheckingPush) {
      host.innerHTML = '<div class="cm-skeleton" style="height:112px;"></div>';
      return;
    }

    const isGranted = pushStatus.permission === 'granted';
    const isDenied = pushStatus.permission === 'denied';
    const hasVapid = Boolean(pushStatus.vapidPublicKey);
    const isSubscribed = Boolean(pushStatus.hasActiveSubscription);

    let statusPillClass = '';
    let statusLabel = 'غير مفعّلة بعد';
    let descText =
      'فعّل إشعارات الهاتف لتصلك تنبيهات الأخبار العاجلة، المراجعة، والرسائل السرية فور وصولها حتى خارج الاستوديو.';

    if (!pushStatus.supported) {
      statusLabel = 'غير مدعومة على هذا المتصفح';
      descText =
        'هذا المتصفح لا يدعم إشعارات النظام؛ للحصول على إشعارات الهاتف ثبّت الاستوديو على الشاشة الرئيسية من Chrome أو Safari.';
    } else if (isDenied) {
      statusPillClass = 'is-denied';
      statusLabel = 'محظورة من إعدادات المتصفح';
      descText =
        'تم منع الإشعارات سابقاً من إعدادات المتصفح. افتح إعدادات الموقع في المتصفح واسمح بالإشعارات ثم أعد التحديث.';
    } else if (isGranted && isSubscribed) {
      statusPillClass = 'is-granted';
      statusLabel = 'متصلة بالسحابة (VAPID)';
      descText =
        'هذا الجهاز مربوط بنجاح بنظام الإشعارات السحابي وجاهز لاستقبال التنبيهات الفورية.';
    } else if (isGranted) {
      statusPillClass = 'is-granted';
      statusLabel = hasVapid ? 'إذن مفعّل — جاهز للربط' : 'مفعّلة على هذا الجهاز';
      descText = hasVapid
        ? 'الإذن ممنوح؛ اضغط «تحديث الربط» لربط هذا الجهاز بمفتاح VAPID السحابي.'
        : 'إشعارات النظام مفعّلة على هذا الجهاز؛ وسيُفعّل الدفع بالخلفية تلقائياً فور ضبط مفتاح VAPID من مركز المطور.';
    }

    const busyPush = busyKey === 'push';

    host.innerHTML = `
      <section class="ntf-push-card">
        <div class="ntf-push-top">
          <div class="ntf-push-info">
            <span class="ntf-push-icon">
              ${iconHtml(isGranted ? 'bell-ring' : 'smartphone', 'hp-icon')}
            </span>
            <div style="min-width:0;">
              <div class="ntf-push-title">إشعارات الهاتف الفورية</div>
              <div class="ntf-push-desc">${escapeHtml(descText)}</div>
            </div>
          </div>

          <span class="ntf-status-pill ${statusPillClass}">
            ${iconHtml(
              isGranted ? 'check-circle-2' : isDenied ? 'ban' : 'bell',
              'hp-icon hp-icon-sm'
            )}
            <span>${escapeHtml(statusLabel)}</span>
          </span>
        </div>

        ${
          pushStatus.supported
            ? `
              <div class="ntf-push-actions">
                ${
                  !isGranted || (hasVapid && !isSubscribed)
                    ? `
                      <button type="button" class="cm-pill-btn is-primary" data-ntf-push="enable" ${
                        busyPush || isDenied ? 'disabled' : ''
                      }>
                        ${iconHtml('bell-ring', 'hp-icon hp-icon-sm')}
                        <span>${isGranted ? 'ربط الجهاز بـ VAPID' : 'تفعيل إشعارات الهاتف'}</span>
                      </button>
                    `
                    : ''
                }
                ${
                  isGranted
                    ? `
                      <button type="button" class="cm-pill-btn is-soft" data-ntf-push="test" ${
                        busyPush ? 'disabled' : ''
                      }>
                        ${iconHtml('send', 'hp-icon hp-icon-sm')}
                        <span>إرسال إشعار تجريبي</span>
                      </button>
                      <button type="button" class="cm-pill-btn" data-ntf-push="disable" ${
                        busyPush ? 'disabled' : ''
                      }>
                        ${iconHtml('bell-off', 'hp-icon hp-icon-sm')}
                        <span>إيقاف على هذا الجهاز</span>
                      </button>
                    `
                    : ''
                }
              </div>
            `
            : ''
        }
      </section>
    `;

    renderIcons(host);
  };

  // ===========================================================================
  // 4. رسم قائمة التعاميم والتنبيهات الإدارية
  // ===========================================================================

  const buildAlertCardHtml = (alert) => {
    const meta = getPriorityMeta(alert.priority);
    const routeLabel = resolveRouteLabel(alert.targetRoute);
    const timeLabel = formatRelativeTimeAr(alert.createdAt) || 'الآن';

    return `
      <article
        class="ntf-card ${!alert.isRead ? 'is-unread' : ''} ${meta.toneClass}"
        data-ntf-card="${escapeAttr(alert.id)}"
      >
        <div class="ntf-card-head">
          <div class="ntf-card-badges">
            <span class="ntf-badge ${meta.toneClass}">
              ${iconHtml(meta.icon, 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(meta.label)}</span>
            </span>
            ${
              alert.isPinned
                ? `<span class="ntf-badge is-pinned">${iconHtml('pin', 'hp-icon hp-icon-sm')}<span>مثبّت</span></span>`
                : ''
            }
            ${
              !alert.isRead
                ? '<span class="ntf-badge is-urgent">جديد</span>'
                : ''
            }
          </div>

          <span style="font-size:0.72rem;font-weight:700;color:var(--hp-ink-muted);">
            ${escapeHtml(timeLabel)}
          </span>
        </div>

        <h3 class="ntf-card-title">${escapeHtml(alert.title)}</h3>
        <p class="ntf-card-body">${escapeHtml(alert.body)}</p>

        <div class="ntf-card-foot">
          <span>بواسطة: ${escapeHtml(alert.createdByName)}</span>

          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${
              alert.targetRoute
                ? `
                  <button
                    type="button"
                    class="cm-pill-btn is-soft"
                    style="height:32px;padding:0 11px;font-size:0.73rem;"
                    data-ntf-open-route="${escapeAttr(alert.targetRoute)}"
                    data-ntf-read-on-jump="${escapeAttr(alert.id)}"
                  >
                    ${iconHtml('arrow-up-left', 'hp-icon hp-icon-sm')}
                    <span>فتح ${escapeHtml(routeLabel)}</span>
                  </button>
                `
                : ''
            }
            ${
              !alert.isRead
                ? `
                  <button
                    type="button"
                    class="cm-pill-btn"
                    style="height:32px;padding:0 11px;font-size:0.73rem;"
                    data-ntf-mark-read="${escapeAttr(alert.id)}"
                  >
                    ${iconHtml('check', 'hp-icon hp-icon-sm')}
                    <span>تمت القراءة</span>
                  </button>
                `
                : ''
            }
            ${
              canManage
                ? `
                  <button
                    type="button"
                    class="cm-head-icon-btn is-danger"
                    style="width:32px;height:32px;border-radius:12px;"
                    data-ntf-delete="${escapeAttr(alert.id)}"
                    title="حذف التعميم"
                    aria-label="حذف التعميم"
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
  };

  const renderAlertsBodyOnly = () => {
    const tabsHost = container.querySelector('[data-ntf-tabs-host]');
    const listHost = container.querySelector('[data-ntf-list-host]');
    const clearBtn = container.querySelector('[data-ntf-action="clear-search"]');
    const readAllBtn = container.querySelector('[data-ntf-action="mark-all-read"]');
    if (!listHost) return;

    const counts = computeCounts();

    if (clearBtn instanceof HTMLElement) clearBtn.hidden = !searchQuery;
    if (readAllBtn instanceof HTMLElement) readAllBtn.hidden = counts.unread === 0;

    if (tabsHost) {
      const tabs = [
        { id: 'all', label: 'الكل', count: counts.all },
        { id: 'unread', label: 'غير مقروء', count: counts.unread },
        { id: 'urgent', label: 'عاجل وهام', count: counts.urgent },
        { id: 'pinned', label: 'مثبّت', count: counts.pinned },
      ];
      tabsHost.innerHTML = tabs
        .map(
          (t) => `
            <button
              type="button"
              role="tab"
              class="cm-tab ${activeTab === t.id ? 'is-active' : ''}"
              data-ntf-tab="${escapeAttr(t.id)}"
              aria-selected="${activeTab === t.id ? 'true' : 'false'}"
            >
              <span>${escapeHtml(t.label)}</span>
              <span class="cm-tab-count">${t.count}</span>
            </button>
          `
        )
        .join('');
    }

    if (isLoadingAlerts) {
      listHost.innerHTML = `
        <div class="ntf-list">
          <div class="cm-skeleton" style="height:118px;"></div>
          <div class="cm-skeleton" style="height:118px;"></div>
        </div>
      `;
      return;
    }

    if (loadError) {
      listHost.innerHTML = `
        <div class="cm-empty">
          <span class="cm-empty-icon">${iconHtml('wifi-off', 'hp-icon hp-icon-lg')}</span>
          <h3>تعذّر تحميل التعاميم والإشعارات</h3>
          <p>${escapeHtml(loadError)}</p>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    const filtered = getFilteredAlerts();
    if (filtered.length === 0) {
      const hasFilter = Boolean(searchQuery.trim() || activeTab !== 'all');
      listHost.innerHTML = `
        <div class="cm-empty">
          <span class="cm-empty-icon">${iconHtml(
            hasFilter ? 'search-x' : 'bell',
            'hp-icon hp-icon-lg'
          )}</span>
          <h3>${hasFilter ? 'لا توجد تنبيهات مطابقة' : 'لا توجد تعاميم أو تنبيهات حالياً'}</h3>
          <p>${
            hasFilter
              ? 'جرّب تغيير البحث أو اختيار تبويب «الكل».'
              : 'ستظهر هنا التعاميم الإدارية والتنبيهات التحريرية العاجلة لجميع أعضاء الكادر فور صدورها.'
          }</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${
              hasFilter
                ? `<button type="button" class="cm-pill-btn is-soft" data-ntf-action="reset-filters">${iconHtml(
                    'rotate-ccw',
                    'hp-icon hp-icon-sm'
                  )}<span>عرض الكل</span></button>`
                : ''
            }
            ${
              canManage
                ? `<button type="button" class="cm-pill-btn is-primary" data-ntf-action="open-create">${iconHtml(
                    'plus',
                    'hp-icon hp-icon-sm'
                  )}<span>إرسال تعميم جديد</span></button>`
                : ''
            }
          </div>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    listHost.innerHTML = `<div class="ntf-list">${filtered.map(buildAlertCardHtml).join('')}</div>`;
    renderIcons(listHost);
  };

  // ===========================================================================
  // 5. ورقة إنشاء تعميم إداري جديد (One UI Bottom Sheet)
  // ===========================================================================

  const renderCreateSheetOnly = () => {
    const backdrop = container.querySelector('[data-ntf-sheet-backdrop]');
    if (!backdrop) return;

    backdrop.hidden = !sheetOpen;
    if (!sheetOpen) {
      backdrop.innerHTML = '';
      return;
    }

    backdrop.innerHTML = `
      <div class="cm-sheet" role="dialog" aria-modal="true">
        <div class="cm-sheet-handle" aria-hidden="true"></div>
        <div class="cm-sheet-head">
          <span class="cm-sheet-title">
            ${iconHtml('megaphone', 'hp-icon hp-icon-sm')}
            <span>نشر تعميم أو تنبيه للكادر</span>
          </span>
          <button type="button" class="cm-head-icon-btn" style="width:34px;height:34px;" data-ntf-sheet-close aria-label="إغلاق">
            ${iconHtml('x', 'hp-icon hp-icon-sm')}
          </button>
        </div>

        <div class="cm-sheet-body">
          <div class="cm-field">
            <label class="cm-label" for="ntf-c-title">عنوان التنبيه *</label>
            <input
              id="ntf-c-title"
              type="text"
              class="cm-input"
              maxlength="140"
              value="${escapeAttr(draft.title)}"
              placeholder="مثال: توجيه عاجل حول تغطية أحداث اليوم"
            >
          </div>

          <div class="cm-field">
            <label class="cm-label" for="ntf-c-body">تفاصيل التعميم *</label>
            <textarea
              id="ntf-c-body"
              class="cm-textarea"
              rows="4"
              placeholder="اكتب نص التعميم أو التوجيه التحريري بوضوح..."
            >${escapeHtml(draft.body)}</textarea>
          </div>

          <div class="cm-field">
            <label class="cm-label" for="ntf-c-priority">درجة الأولوية</label>
            <select id="ntf-c-priority" class="cm-select">
              <option value="${ANNOUNCEMENT_PRIORITIES.NORMAL}" ${
      draft.priority === ANNOUNCEMENT_PRIORITIES.NORMAL ? 'selected' : ''
    }>تعميم تحريري عادي</option>
              <option value="${ANNOUNCEMENT_PRIORITIES.IMPORTANT}" ${
      draft.priority === ANNOUNCEMENT_PRIORITIES.IMPORTANT ? 'selected' : ''
    }>تنبيه هام</option>
              <option value="${ANNOUNCEMENT_PRIORITIES.URGENT}" ${
      draft.priority === ANNOUNCEMENT_PRIORITIES.URGENT ? 'selected' : ''
    }>عاجل وفوري</option>
            </select>
          </div>

          <div class="cm-field">
            <label class="cm-label" for="ntf-c-route">ربط بقسم في الاستوديو (اختياري)</label>
            <select id="ntf-c-route" class="cm-select">
              ${TARGET_ROUTE_OPTIONS.map(
                (opt) =>
                  `<option value="${escapeAttr(opt.id)}" ${
                    draft.targetRoute === opt.id ? 'selected' : ''
                  }>${escapeHtml(opt.label)}</option>`
              ).join('')}
            </select>
          </div>

          <button
            type="button"
            class="cm-pill-btn ${draft.isPinned ? 'is-soft' : ''}"
            style="justify-content:flex-start;"
            data-ntf-draft-toggle="pin"
          >
            ${iconHtml('pin', 'hp-icon hp-icon-sm')}
            <span>${draft.isPinned ? 'مثبّت في أعلى المركز (مفعّل)' : 'تثبيت التعميم في الصدارة'}</span>
          </button>
        </div>

        <div class="cm-sheet-foot">
          <button type="button" class="cm-pill-btn" data-ntf-sheet-close>إلغاء</button>
          <button type="button" class="cm-pill-btn is-primary" data-ntf-create-submit ${
            busyKey === 'create' ? 'disabled' : ''
          }>
            ${iconHtml('send', 'hp-icon hp-icon-sm')}
            <span>نشر التعميم الآن</span>
          </button>
        </div>
      </div>
    `;
    renderIcons(backdrop);
  };

  // ===========================================================================
  // 6. بناء الهيكل العام والاشتراك اللحظي في التعاميم
  // ===========================================================================

  container.innerHTML = `
    <div class="ntf-page">
      <section class="ntf-hero">
        <div class="ntf-hero-top">
          <div class="cm-hero-title-wrap">
            <h1 class="cm-hero-title">
              <span class="cm-hero-title-icon">${iconHtml('bell', 'hp-icon')}</span>
              <span>مركز الإشعارات والتعاميم</span>
            </h1>
            <p class="cm-hero-sub">
              متابعة التعاميم التحريرية العاجلة وتفعيل إشعارات الهاتف الفورية لهذا الجهاز.
            </p>
          </div>

          <div class="cm-hero-actions">
            <button type="button" class="cm-pill-btn is-soft" data-ntf-action="mark-all-read" hidden>
              ${iconHtml('check-check', 'hp-icon hp-icon-sm')}
              <span>قراءة الكل</span>
            </button>
            ${
              canManage
                ? `
                  <button type="button" class="cm-pill-btn is-primary" data-ntf-action="open-create">
                    ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                    <span>تعميم جديد</span>
                  </button>
                `
                : ''
            }
          </div>
        </div>

        <div class="cm-search-wrap">
          <span class="cm-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
          <input
            id="ntf-search"
            type="search"
            class="cm-search-input"
            value="${escapeAttr(searchQuery)}"
            placeholder="بحث ذكي في التعاميم والتنبيهات..."
            autocomplete="off"
          >
          <button
            type="button"
            class="cm-search-clear"
            data-ntf-action="clear-search"
            aria-label="مسح البحث"
            hidden
          >
            ${iconHtml('x', 'hp-icon hp-icon-sm')}
          </button>
        </div>

        <div class="cm-tabs" role="tablist" data-ntf-tabs-host></div>
      </section>

      <div data-ntf-push-host></div>
      <div data-ntf-list-host></div>
      <div class="cm-sheet-backdrop" data-ntf-sheet-backdrop hidden></div>
    </div>
  `;

  renderIcons(container);
  renderAlertsBodyOnly();
  refreshPushStatus();

  const unsubAlerts = subscribeAnnouncements({
    onData: (list) => {
      if (disposed) return;
      isLoadingAlerts = false;
      loadError = '';
      alerts = list;
      searchIndex.updateItems(alerts);
      syncUnreadCounterInState();
      renderAlertsBodyOnly();
    },
    onError: (err) => {
      if (disposed) return;
      isLoadingAlerts = false;
      loadError = err?.message || 'تعذّر جلب التعاميم من Firestore.';
      renderAlertsBodyOnly();
    },
  });

  // ===========================================================================
  // 7. ربط الأحداث والإجراءات
  // ===========================================================================

  const markSingleRead = async (alertId) => {
    const item = alerts.find((a) => a.id === alertId);
    if (!item || item.isRead) return;
    item.isRead = true;
    syncUnreadCounterInState();
    renderAlertsBodyOnly();
    await markAnnouncementAsRead(alertId);
  };

  const onInput = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.id === 'ntf-search' && t instanceof HTMLInputElement) {
      searchQuery = t.value;
      renderAlertsBodyOnly();
    } else if (t.id === 'ntf-c-title' && t instanceof HTMLInputElement) {
      draft.title = t.value;
    } else if (t.id === 'ntf-c-body' && t instanceof HTMLTextAreaElement) {
      draft.body = t.value;
    }
  };

  const onChange = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLSelectElement)) return;
    if (t.id === 'ntf-c-priority') draft.priority = t.value;
    else if (t.id === 'ntf-c-route') draft.targetRoute = t.value;
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    // 1) إغلاق ورقة إنشاء التعميم
    if (el.hasAttribute('data-ntf-sheet-backdrop') || el.closest('[data-ntf-sheet-close]')) {
      sheetOpen = false;
      renderCreateSheetOnly();
      return;
    }

    // 2) تبويبات التصفية
    const tabBtn = el.closest('[data-ntf-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const next = tabBtn.getAttribute('data-ntf-tab') || 'all';
      if (next !== activeTab) {
        activeTab = next;
        renderAlertsBodyOnly();
      }
      return;
    }

    // 3) أزرار الترويسة
    const actBtn = el.closest('[data-ntf-action]');
    if (actBtn instanceof HTMLButtonElement) {
      const act = actBtn.getAttribute('data-ntf-action');
      if (act === 'open-create') {
        draft = createEmptyAnnouncementDraft();
        sheetOpen = true;
        renderCreateSheetOnly();
      } else if (act === 'clear-search') {
        searchQuery = '';
        const inp = container.querySelector('#ntf-search');
        if (inp instanceof HTMLInputElement) {
          inp.value = '';
          inp.focus();
        }
        renderAlertsBodyOnly();
      } else if (act === 'reset-filters') {
        searchQuery = '';
        activeTab = 'all';
        const inp = container.querySelector('#ntf-search');
        if (inp instanceof HTMLInputElement) inp.value = '';
        renderAlertsBodyOnly();
      } else if (act === 'mark-all-read') {
        const unreadItems = alerts.filter((a) => !a.isRead);
        for (const item of unreadItems) item.isRead = true;
        syncUnreadCounterInState();
        renderAlertsBodyOnly();
        await Promise.all(unreadItems.map((item) => markAnnouncementAsRead(item.id)));
        showToast('تم تعليم جميع التنبيهات كمقروءة.', { type: 'success' });
      }
      return;
    }

    // 4) إجراءات بطاقة إشعارات الهاتف (Push / VAPID)
    const pushBtn = el.closest('[data-ntf-push]');
    if (pushBtn instanceof HTMLButtonElement) {
      const op = pushBtn.getAttribute('data-ntf-push');
      if (busyKey) return;
      busyKey = 'push';
      setButtonBusy(pushBtn, true);
      try {
        if (op === 'enable') {
          const res = await enablePhonePushNotifications();
          showToast(
            res.hasVapidSubscription
              ? 'تم تفعيل وربط إشعارات الهاتف بنجاح.'
              : 'تم تفعيل إشعارات الهاتف على هذا الجهاز بنجاح.',
            { type: 'success', duration: 3600 }
          );
          await refreshPushStatus();
        } else if (op === 'test') {
          await sendLocalTestPhoneNotification();
          showToast('تم إرسال الإشعار التجريبي إلى هاتفك.', { type: 'info' });
        } else if (op === 'disable') {
          const ok = await confirmModal({
            title: 'إيقاف إشعارات الهاتف على هذا الجهاز',
            icon: 'bell-off',
            tone: 'warning',
            message: 'لن تصلك إشعارات فورية على هذا الجهاز حتى تعيد تفعيلها. هل تؤكد؟',
            confirmText: 'إيقاف الإشعارات',
            cancelText: 'إلغاء',
          });
          if (ok && !disposed) {
            await disablePhonePushNotifications();
            showToast('تم إيقاف اشتراك الإشعارات لهذا الجهاز.', { type: 'info' });
            await refreshPushStatus();
          }
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر تحديث إعداد إشعارات الهاتف.', {
            type: 'error',
            duration: 5000,
          });
        }
      } finally {
        busyKey = '';
        if (!disposed) setButtonBusy(pushBtn, false);
      }
      return;
    }

    // 5) نموذج إنشاء تعميم
    if (el.closest('[data-ntf-draft-toggle="pin"]')) {
      draft.isPinned = !draft.isPinned;
      renderCreateSheetOnly();
      return;
    }

    const createSubmit = el.closest('[data-ntf-create-submit]');
    if (createSubmit instanceof HTMLButtonElement) {
      if (busyKey) return;
      busyKey = 'create';
      setButtonBusy(createSubmit, true, 'جارٍ النشر...');
      try {
        await createAnnouncement(draft);
        if (!disposed) {
          sheetOpen = false;
          renderCreateSheetOnly();
          showToast('تم نشر التعميم لجميع أعضاء الكادر بنجاح.', { type: 'success' });
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر نشر التعميم.', { type: 'error' });
        }
      } finally {
        busyKey = '';
        if (!disposed) setButtonBusy(createSubmit, false);
      }
      return;
    }

    // 6) إجراءات بطاقات التنبيهات (انتقال للقسم / قراءة / حذف)
    const jumpBtn = el.closest('[data-ntf-open-route]');
    if (jumpBtn instanceof HTMLButtonElement) {
      const targetRoute = jumpBtn.getAttribute('data-ntf-open-route') || '';
      const alertId = jumpBtn.getAttribute('data-ntf-read-on-jump') || '';
      if (alertId) await markSingleRead(alertId);
      if (targetRoute) await navigateTo(targetRoute);
      return;
    }

    const markBtn = el.closest('[data-ntf-mark-read]');
    if (markBtn instanceof HTMLButtonElement) {
      const aid = markBtn.getAttribute('data-ntf-mark-read') || '';
      if (aid) await markSingleRead(aid);
      return;
    }

    const delBtn = el.closest('[data-ntf-delete]');
    if (delBtn instanceof HTMLButtonElement) {
      const aid = delBtn.getAttribute('data-ntf-delete') || '';
      const item = alerts.find((a) => a.id === aid);
      if (!item) return;
      const ok = await confirmModal({
        title: 'حذف التعميم الإداري',
        icon: 'trash-2',
        tone: 'danger',
        message: `سيتم حذف تنبيه «${item.title}» نهائياً لدى جميع أعضاء الكادر. هل أنت متأكد؟`,
        confirmText: 'حذف نهائي',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;
      try {
        await deleteAnnouncementById(aid);
        showToast('تم حذف التعميم.', { type: 'info' });
      } catch (err) {
        showToast(err?.message || 'تعذّر حذف التعميم.', { type: 'error' });
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    if (typeof unsubAlerts === 'function') unsubAlerts();
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderNotificationsView;

// === END OF js/views/notifications/notifications.js ===
