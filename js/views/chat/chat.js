// =============================================================================
// شاشة وتطبيق «المراسلات السرية» بوضع ملء الشاشة — استوديو حجرية برس
// هوية عصرية (Samsung One UI + Apple Liquid Glass) + نمط واتساب الزجاجي للغرف
// محادثات فردية وجماعية + صور عبر R2 + ردود مقتبسة + تثبيت وحذف + عارض صور مكبّر
// فصل تام بين ساحة الرسائل وشريط الكتابة لمنع إغلاق لوحة المفاتيح أثناء المزامنة
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import { navigateTo, setFullscreenMode } from '../../core/router.js';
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
  CHAT_MESSAGE_TYPES,
  canUseSecretChat,
  createGroupSecretChat,
  createOrOpenDirectChat,
  deleteSecretChatRoom,
  deleteSecretMessage,
  listChatEligibleContacts,
  markSecretRoomAsRead,
  sendSecretMessage,
  subscribeRoomMessages,
  subscribeSecretChatRooms,
  togglePinSecretMessage,
  toggleSecretRoomFlag,
  uploadChatPhotoFile,
} from '../../services/comms-service.js';
import { setDockHidden } from '../../shell/dock.js';

// =============================================================================
// 1. تحميل التنسيقات وأدوات تنسيق الوقت والتاريخ
// =============================================================================

function ensureCommsStylesheet() {
  if (document.getElementById('hp-comms-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-comms-css';
  link.rel = 'stylesheet';
  link.href = './css/comms.css';
  document.head.appendChild(link);
}

function getArabicInitials(name = '') {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'س';
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0] || ''}${parts[1][0] || ''}`;
}

function formatClockAr(dateObj) {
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

function getDateDayKey(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return 'today';
  return `${dateObj.getFullYear()}-${dateObj.getMonth() + 1}-${dateObj.getDate()}`;
}

function formatDayDividerAr(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return 'اليوم';
  const now = new Date();
  const todayKey = getDateDayKey(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yestKey = getDateDayKey(yesterday);
  const targetKey = getDateDayKey(dateObj);

  if (targetKey === todayKey) return 'اليوم';
  if (targetKey === yestKey) return 'أمس';

  try {
    return dateObj.toLocaleDateString('ar-YE', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
  } catch {
    return targetKey;
  }
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «المراسلات السرية»
// =============================================================================

export async function renderChatView(container, params = {}) {
  if (!container) return () => {};
  ensureCommsStylesheet();

  const initState = appState.getState();
  if (!canUseSecretChat(initState)) {
    container.innerHTML = `
      <div class="cm-page">
        <div class="cm-empty">
          <span class="cm-empty-icon">${iconHtml('lock', 'hp-icon hp-icon-lg')}</span>
          <h3>قناة المراسلات السرية محصورة بالمخوّلين</h3>
          <p>لا يملك حسابك حالياً صلاحية الدخول إلى المراسلات السرية، أو أن القناة متوقفة مؤقتاً من الإعدادات.</p>
          <button type="button" class="cm-pill-btn is-primary" data-cm-goto-home>
            ${iconHtml('home', 'hp-icon hp-icon-sm')}
            <span>العودة لغرفة الأخبار</span>
          </button>
        </div>
      </div>
    `;
    renderIcons(container);
    const onDenied = (ev) => {
      if (ev.target instanceof Element && ev.target.closest('[data-cm-goto-home]')) {
        navigateTo('dashboard');
      }
    };
    container.addEventListener('click', onDenied);
    return () => container.removeEventListener('click', onDenied);
  }

  let disposed = false;
  let isLoadingRooms = true;
  let roomsError = '';
  let rooms = [];

  let activeTab = 'all'; // all | unread | pinned | group
  let searchQuery = '';
  let selectedRoomId = String(params?.roomId || params?.id || '').trim();
  let mountedRoomId = '';
  let currentMode = ''; // 'inbox' | 'room'
  let savedScrollY = 0;
  let busyKey = '';

  // حالة غرفة المحادثة المفتوحة
  let roomMessages = [];
  let isLoadingMessages = false;
  let unsubMessages = null;
  let activeMessageMenuId = '';
  let lightboxUrl = '';

  // حالة شريط الإرسال (معزولة تماماً عن تحديث الرسائل اللحظي)
  let composerText = '';
  let composerUrgent = false;
  let composerReply = null; // { id, senderName, text }
  let composerMediaUrl = '';
  let isUploadingMedia = false;

  // حالة الأوراق السفلية (محادثة جديدة / تفاصيل الغرفة)
  let activeSheet = ''; // '' | 'new-chat' | 'room-info'
  let newChatMode = 'direct'; // 'direct' | 'group'
  let contactsCache = null;
  let isLoadingContacts = false;
  let contactQuery = '';
  let selectedGroupUids = new Set();
  let groupTitleDraft = '';
  let groupDescDraft = '';

  const myUid = initState.auth?.user?.uid || initState.auth?.staff?.uid || '';
  const actorIsAdmin = appState.isAdmin(initState) || appState.isDeveloper(initState);

  const searchIndex = createSmartSearchIndex([], {
    fields: [
      { key: 'title', weight: 4.0 },
      { key: 'lastMessageText', weight: 2.2 },
      { key: 'description', weight: 1.5 },
    ],
    pinnedKey: 'isPinned',
  });

  const getSelectedRoom = () =>
    selectedRoomId ? rooms.find((r) => r.id === selectedRoomId) || null : null;

  const setRoomFullScreenChrome = (isOpen) => {
    if (isOpen) {
      document.body.dataset.chatRoom = 'open';
      setFullscreenMode(true);
      setDockHidden(true);
    } else {
      delete document.body.dataset.chatRoom;
      setFullscreenMode(false);
      setDockHidden(false);
    }
  };

  const detachMessagesListener = () => {
    if (typeof unsubMessages === 'function') {
      try {
        unsubMessages();
      } catch {
        // تجاهل
      }
      unsubMessages = null;
    }
  };

  const scrollMessagesToBottom = (smooth = false) => {
    const scroller = container.querySelector('[data-cm-messages-scroll]');
    if (!(scroller instanceof HTMLElement)) return;
    window.requestAnimationFrame(() => {
      if (disposed) return;
      scroller.scrollTo({
        top: scroller.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    });
  };

  const isNearBottom = () => {
    const scroller = container.querySelector('[data-cm-messages-scroll]');
    if (!(scroller instanceof HTMLElement)) return true;
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
  };

  const attachMessagesListener = (roomId) => {
    detachMessagesListener();
    roomMessages = [];
    activeMessageMenuId = '';
    if (!roomId) return;

    isLoadingMessages = true;
    renderMessagesListOnly({ forceScrollBottom: true });

    unsubMessages = subscribeRoomMessages(roomId, {
      onData: (msgs) => {
        if (disposed || selectedRoomId !== roomId) return;
        const wasInitial = isLoadingMessages;
        const shouldFollow = wasInitial || isNearBottom();
        isLoadingMessages = false;
        roomMessages = msgs;

        renderPinnedBarOnly();
        renderMessagesListOnly({ forceScrollBottom: shouldFollow, smooth: !wasInitial });

        // تعليم الغرفة كمقروءة بصمت أثناء فتحها
        const curRoom = getSelectedRoom();
        if (curRoom?.hasUnread) {
          markSecretRoomAsRead(roomId);
        }
      },
      onError: () => {
        if (disposed || selectedRoomId !== roomId) return;
        isLoadingMessages = false;
        renderMessagesListOnly({ forceScrollBottom: false });
      },
    });
  };

  // ===========================================================================
  // 3. قائمة المحادثات السرية (Inbox)
  // ===========================================================================

  const computeRoomCounts = () => {
    const c = { all: rooms.length, unread: 0, pinned: 0, group: 0 };
    for (const r of rooms) {
      if (r.hasUnread) c.unread += 1;
      if (r.isPinned) c.pinned += 1;
      if (r.type === 'group') c.group += 1;
    }
    return c;
  };

  const getFilteredRooms = () => {
    const base = searchQuery.trim() ? searchIndex.search(searchQuery) : rooms;
    if (activeTab === 'unread') return base.filter((r) => r.hasUnread);
    if (activeTab === 'pinned') return base.filter((r) => r.isPinned);
    if (activeTab === 'group') return base.filter((r) => r.type === 'group');
    return base;
  };

  const buildRoomCardHtml = (room) => {
    const isGroup = room.type === 'group';
    const timeLabel = formatRelativeTimeAr(room.lastMessageAt || room.updatedAt);
    const senderPrefix =
      room.lastMessageSenderUid === myUid
        ? 'أنت: '
        : isGroup && room.lastMessageSenderName
        ? `${room.lastMessageSenderName}: `
        : '';
    const previewBody = room.lastMessageText || 'ابدأ المراسلة الآن...';

    return `
      <article
        class="cm-room-card ${room.hasUnread ? 'is-unread' : ''}"
        data-cm-open-room="${escapeAttr(room.id)}"
        role="button"
        tabindex="0"
      >
        <span class="cm-avatar ${isGroup ? 'is-group' : ''}">
          ${
            !isGroup && room.peerPhoto
              ? `<img src="${escapeAttr(room.peerPhoto)}" alt="" loading="lazy">`
              : isGroup
              ? iconHtml('users', 'hp-icon')
              : escapeHtml(getArabicInitials(room.title))
          }
        </span>

        <div class="cm-room-body">
          <div class="cm-room-row-top">
            <span class="cm-room-name">${escapeHtml(room.title)}</span>
            <span class="cm-room-time">${escapeHtml(timeLabel || 'الآن')}</span>
          </div>

          <div class="cm-room-row-bot">
            <span class="cm-room-preview">${escapeHtml(`${senderPrefix}${previewBody}`)}</span>
            <span class="cm-room-indicators">
              ${room.isPinned ? iconHtml('pin', 'hp-icon hp-icon-sm') : ''}
              ${room.isMuted ? iconHtml('bell-off', 'hp-icon hp-icon-sm') : ''}
              ${room.hasUnread ? '<span class="cm-unread-pill">جديد</span>' : ''}
            </span>
          </div>
        </div>
      </article>
    `;
  };

  const renderInboxBodyOnly = () => {
    const tabsHost = container.querySelector('[data-cm-tabs-host]');
    const listHost = container.querySelector('[data-cm-rooms-host]');
    const clearBtn = container.querySelector('[data-cm-action="clear-search"]');
    if (!listHost) return;

    if (clearBtn instanceof HTMLElement) clearBtn.hidden = !searchQuery;

    const counts = computeRoomCounts();
    if (tabsHost) {
      const tabs = [
        { id: 'all', label: 'الكل', count: counts.all },
        { id: 'unread', label: 'غير مقروء', count: counts.unread },
        { id: 'pinned', label: 'مثبّت', count: counts.pinned },
        { id: 'group', label: 'المجموعات', count: counts.group },
      ];
      tabsHost.innerHTML = tabs
        .map(
          (t) => `
            <button
              type="button"
              role="tab"
              class="cm-tab ${activeTab === t.id ? 'is-active' : ''}"
              data-cm-tab="${escapeAttr(t.id)}"
              aria-selected="${activeTab === t.id ? 'true' : 'false'}"
            >
              <span>${escapeHtml(t.label)}</span>
              <span class="cm-tab-count">${t.count}</span>
            </button>
          `
        )
        .join('');
    }

    if (isLoadingRooms) {
      listHost.innerHTML = `
        <div class="cm-rooms-list">
          <div class="cm-skeleton"></div>
          <div class="cm-skeleton"></div>
          <div class="cm-skeleton"></div>
        </div>
      `;
      return;
    }

    if (roomsError) {
      listHost.innerHTML = `
        <div class="cm-empty">
          <span class="cm-empty-icon">${iconHtml('wifi-off', 'hp-icon hp-icon-lg')}</span>
          <h3>تعذّر الاتصال بالمراسلات السرية</h3>
          <p>${escapeHtml(roomsError)}</p>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    const filtered = getFilteredRooms();
    if (filtered.length === 0) {
      const hasFilter = Boolean(searchQuery.trim() || activeTab !== 'all');
      listHost.innerHTML = `
        <div class="cm-empty">
          <span class="cm-empty-icon">${iconHtml(
            hasFilter ? 'search-x' : 'message-circle',
            'hp-icon hp-icon-lg'
          )}</span>
          <h3>${hasFilter ? 'لا توجد محادثات مطابقة' : 'لا توجد محادثات سرية بعد'}</h3>
          <p>${
            hasFilter
              ? 'جرّب تغيير عبارة البحث أو عرض جميع المحادثات.'
              : 'ابدأ محادثة فردية آمنة مع أحد الزملاء أو أنشئ غرفة سرية لفريق التحقيق.'
          }</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${
              hasFilter
                ? `<button type="button" class="cm-pill-btn is-soft" data-cm-action="reset-filters">${iconHtml(
                    'rotate-ccw',
                    'hp-icon hp-icon-sm'
                  )}<span>عرض الكل</span></button>`
                : ''
            }
            <button type="button" class="cm-pill-btn is-primary" data-cm-action="open-new-chat">
              ${iconHtml('message-square-plus', 'hp-icon hp-icon-sm')}
              <span>محادثة جديدة</span>
            </button>
          </div>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    listHost.innerHTML = `<div class="cm-rooms-list">${filtered
      .map(buildRoomCardHtml)
      .join('')}</div>`;
    renderIcons(listHost);
  };

  const renderInboxShell = () => {
    currentMode = 'inbox';
    mountedRoomId = '';
    detachMessagesListener();
    setRoomFullScreenChrome(false);

    container.innerHTML = `
      <div class="cm-page">
        <section class="cm-hero">
          <div class="cm-hero-top">
            <div class="cm-hero-title-wrap">
              <h1 class="cm-hero-title">
                <span class="cm-hero-title-icon">${iconHtml('shield-check', 'hp-icon')}</span>
                <span>المراسلات السرية</span>
              </h1>
              <p class="cm-hero-sub">
                قناة تواصل تحريرية خاصة ومحمية للزملاء المخوّلين — تفتح كل محادثة بملء الشاشة.
              </p>
            </div>
            <div class="cm-hero-actions">
              <button type="button" class="cm-pill-btn is-primary" data-cm-action="open-new-chat">
                ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                <span>محادثة جديدة</span>
              </button>
            </div>
          </div>

          <div class="cm-search-wrap">
            <span class="cm-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
            <input
              id="cm-search"
              type="search"
              class="cm-search-input"
              value="${escapeAttr(searchQuery)}"
              placeholder="ابحث باسم الزميل، اسم الغرفة أو آخر رسالة..."
              autocomplete="off"
            >
            <button
              type="button"
              class="cm-search-clear"
              data-cm-action="clear-search"
              aria-label="مسح البحث"
              ${searchQuery ? '' : 'hidden'}
            >
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="cm-tabs" role="tablist" data-cm-tabs-host></div>
        </section>

        <div data-cm-rooms-host></div>
        <div class="cm-sheet-backdrop" data-cm-sheet-backdrop hidden></div>
      </div>
    `;

    renderIcons(container);
    renderInboxBodyOnly();
    renderSheetUI();
  };

  // ===========================================================================
  // 4. غرفة المحادثة بوضع ملء الشاشة (Full-Screen WhatsApp Glass Mode)
  // ===========================================================================

  const renderRoomHeaderOnly = (room) => {
    const headHost = container.querySelector('[data-cm-room-head]');
    if (!headHost || !room) return;

    const isGroup = room.type === 'group';
    const membersCount = room.participantUids.length;
    const subLabel = isGroup
      ? `${membersCount} أعضاء في الغرفة السرية`
      : 'قناة سرية محمية — حجرية برس';

    headHost.innerHTML = `
      <div class="cm-room-head-start">
        <button type="button" class="cm-head-icon-btn" data-cm-room-op="back" aria-label="رجوع للمحادثات">
          ${iconHtml('arrow-right', 'hp-icon')}
        </button>

        <span class="cm-avatar is-sm ${isGroup ? 'is-group' : ''}" data-cm-room-op="info">
          ${
            !isGroup && room.peerPhoto
              ? `<img src="${escapeAttr(room.peerPhoto)}" alt="">`
              : isGroup
              ? iconHtml('users', 'hp-icon hp-icon-sm')
              : escapeHtml(getArabicInitials(room.title))
          }
        </span>

        <div class="cm-room-title-meta" data-cm-room-op="info">
          <span class="cm-room-title">${escapeHtml(room.title)}</span>
          <span class="cm-room-sub">
            <span class="cm-room-sub-dot" aria-hidden="true"></span>
            <span>${escapeHtml(subLabel)}</span>
          </span>
        </div>
      </div>

      <div class="cm-room-head-actions">
        <button
          type="button"
          class="cm-head-icon-btn ${room.isPinned ? 'is-active' : ''}"
          data-cm-room-op="toggle-pin-room"
          title="${room.isPinned ? 'إلغاء تثبيت المحادثة' : 'تثبيت المحادثة'}"
          aria-label="تثبيت المحادثة"
        >
          ${iconHtml('pin', 'hp-icon hp-icon-sm')}
        </button>
        <button
          type="button"
          class="cm-head-icon-btn ${room.isMuted ? 'is-active' : ''}"
          data-cm-room-op="toggle-mute-room"
          title="${room.isMuted ? 'تفعيل التنبيهات' : 'كتم المحادثة'}"
          aria-label="كتم المحادثة"
        >
          ${iconHtml(room.isMuted ? 'bell-off' : 'bell', 'hp-icon hp-icon-sm')}
        </button>
        <button
          type="button"
          class="cm-head-icon-btn"
          data-cm-room-op="info"
          title="تفاصيل الغرفة"
          aria-label="تفاصيل الغرفة"
        >
          ${iconHtml('info', 'hp-icon hp-icon-sm')}
        </button>
      </div>
    `;

    renderIcons(headHost);
  };

  const renderPinnedBarOnly = () => {
    const bar = container.querySelector('[data-cm-pinned-bar]');
    if (!(bar instanceof HTMLElement)) return;

    const latestPinned = [...roomMessages]
      .reverse()
      .find((m) => m.isPinned && !m.isDeleted);

    if (!latestPinned) {
      bar.hidden = true;
      bar.innerHTML = '';
      return;
    }

    bar.hidden = false;
    bar.setAttribute('data-cm-jump-msg', latestPinned.id);
    bar.innerHTML = `
      <div class="cm-pinned-info">
        <span class="cm-pinned-kicker">
          ${iconHtml('pin', 'hp-icon hp-icon-sm')}
          <span>رسالة مثبّتة • ${escapeHtml(latestPinned.senderName)}</span>
        </span>
        <span class="cm-pinned-text">${escapeHtml(
          latestPinned.text || 'صورة مرفقة'
        )}</span>
      </div>
      ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
    `;
    renderIcons(bar);
  };

  const renderMessagesListOnly = ({ forceScrollBottom = false, smooth = false } = {}) => {
    const host = container.querySelector('[data-cm-messages-scroll]');
    if (!(host instanceof HTMLElement)) return;

    const curRoom = getSelectedRoom();
    const isGroup = curRoom?.type === 'group';

    if (isLoadingMessages) {
      host.innerHTML = `
        <div class="cm-skeleton" style="width:72%;height:68px;align-self:flex-end;"></div>
        <div class="cm-skeleton" style="width:66%;height:64px;align-self:flex-start;"></div>
        <div class="cm-skeleton" style="width:58%;height:56px;align-self:flex-end;"></div>
      `;
      return;
    }

    if (roomMessages.length === 0) {
      host.innerHTML = `
        <div class="cm-empty" style="margin:auto 0;">
          <span class="cm-empty-icon">${iconHtml('lock', 'hp-icon hp-icon-lg')}</span>
          <h3>بدأت محادثة سرية آمنة</h3>
          <p>اكتب أول رسالة بالأسفل أو أرفق صورة ميدانية لمشاركتها فوراً مع ${
            isGroup ? 'أعضاء الغرفة' : escapeHtml(curRoom?.title || 'زميلك')
          }.</p>
        </div>
      `;
      renderIcons(host);
      return;
    }

    let lastDayKey = '';
    const htmlParts = [];

    for (const msg of roomMessages) {
      const dayKey = getDateDayKey(msg.createdAt);
      if (dayKey !== lastDayKey) {
        lastDayKey = dayKey;
        htmlParts.push(`<div class="cm-date-pill">${escapeHtml(formatDayDividerAr(msg.createdAt))}</div>`);
      }

      const isMine = msg.senderUid === myUid;
      const isUrgent = msg.type === CHAT_MESSAGE_TYPES.URGENT && !msg.isDeleted;
      const showMenu = activeMessageMenuId === msg.id && !msg.isDeleted;
      const canDeleteMsg = isMine || actorIsAdmin;

      htmlParts.push(`
        <div class="cm-msg-row ${isMine ? 'is-mine' : 'is-theirs'}" id="cm-msg-${escapeAttr(msg.id)}">
          <div
            class="cm-bubble ${isUrgent ? 'is-urgent' : ''} ${msg.isDeleted ? 'is-deleted' : ''}"
            data-cm-msg-tap="${escapeAttr(msg.id)}"
          >
            ${
              !isMine && isGroup
                ? `<span class="cm-msg-sender">${escapeHtml(msg.senderName)}</span>`
                : ''
            }

            ${
              isUrgent
                ? `<span class="cm-urgent-tag">${iconHtml('zap', 'hp-icon hp-icon-sm')}<span>رسالة عاجلة</span></span>`
                : ''
            }

            ${
              msg.replyTo && !msg.isDeleted
                ? `
                  <div class="cm-reply-quote">
                    <span class="cm-reply-quote-name">${escapeHtml(msg.replyTo.senderName)}</span>
                    <span class="cm-reply-quote-text">${escapeHtml(msg.replyTo.text)}</span>
                  </div>
                `
                : ''
            }

            ${
              msg.mediaUrl && !msg.isDeleted
                ? `
                  <div class="cm-msg-media" data-cm-zoom-img="${escapeAttr(msg.mediaUrl)}">
                    <img src="${escapeAttr(msg.mediaUrl)}" alt="" loading="lazy">
                  </div>
                `
                : ''
            }

            ${
              msg.isDeleted
                ? '<div class="cm-msg-text">تم حذف هذه الرسالة</div>'
                : msg.text
                ? `<div class="cm-msg-text">${escapeHtml(msg.text)}</div>`
                : ''
            }

            <div class="cm-msg-foot">
              ${msg.isPinned && !msg.isDeleted ? iconHtml('pin', 'hp-icon hp-icon-sm') : ''}
              <span>${escapeHtml(formatClockAr(msg.createdAt) || 'الآن')}</span>
              ${isMine ? iconHtml('check-check', 'hp-icon hp-icon-sm') : ''}
            </div>
          </div>

          ${
            showMenu
              ? `
                <div class="cm-msg-actions">
                  <button type="button" class="cm-msg-act-btn" data-cm-msg-op="reply:${escapeAttr(msg.id)}">
                    ${iconHtml('reply', 'hp-icon hp-icon-sm')}
                    <span>رد</span>
                  </button>
                  ${
                    msg.text
                      ? `
                        <button type="button" class="cm-msg-act-btn" data-cm-msg-op="copy:${escapeAttr(msg.id)}">
                          ${iconHtml('copy', 'hp-icon hp-icon-sm')}
                          <span>نسخ</span>
                        </button>
                      `
                      : ''
                  }
                  <button type="button" class="cm-msg-act-btn" data-cm-msg-op="pin:${escapeAttr(msg.id)}">
                    ${iconHtml('pin', 'hp-icon hp-icon-sm')}
                    <span>${msg.isPinned ? 'إلغاء تثبيت' : 'تثبيت'}</span>
                  </button>
                  ${
                    canDeleteMsg
                      ? `
                        <button type="button" class="cm-msg-act-btn is-danger" data-cm-msg-op="delete:${escapeAttr(msg.id)}">
                          ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                          <span>حذف</span>
                        </button>
                      `
                      : ''
                  }
                </div>
              `
              : ''
          }
        </div>
      `);
    }

    host.innerHTML = htmlParts.join('');
    renderIcons(host);

    if (forceScrollBottom) {
      scrollMessagesToBottom(smooth);
    }
  };

  const renderComposerContextOnly = () => {
    const bar = container.querySelector('[data-cm-context-bar]');
    const pill = container.querySelector('[data-cm-composer-pill]');
    const urgentBtn = container.querySelector('[data-cm-comp="toggle-urgent"]');
    const photoBtn = container.querySelector('[data-cm-comp="pick-photo"]');
    const sendBtn = container.querySelector('[data-cm-comp="send"]');

    if (pill) pill.classList.toggle('is-urgent-mode', composerUrgent);
    if (urgentBtn) urgentBtn.classList.toggle('is-on', composerUrgent);
    if (photoBtn instanceof HTMLButtonElement) photoBtn.disabled = isUploadingMedia;
    if (sendBtn instanceof HTMLButtonElement) {
      sendBtn.disabled =
        isUploadingMedia ||
        busyKey === 'send' ||
        (!composerText.trim() && !composerMediaUrl);
    }

    if (!(bar instanceof HTMLElement)) return;

    if (!composerReply && !composerMediaUrl && !isUploadingMedia) {
      bar.hidden = true;
      bar.innerHTML = '';
      return;
    }

    bar.hidden = false;

    if (isUploadingMedia) {
      bar.innerHTML = `
        <div class="cm-context-preview">
          <div class="cm-context-text-wrap">
            <span class="cm-context-kicker">جارٍ ضغط ورفع الصورة...</span>
            <span class="cm-context-body">يتم الرفع الآمن إلى التخزين السحابي (R2).</span>
          </div>
        </div>
      `;
      return;
    }

    if (composerMediaUrl) {
      bar.innerHTML = `
        <div class="cm-context-preview">
          <img class="cm-context-thumb" src="${escapeAttr(composerMediaUrl)}" alt="">
          <div class="cm-context-text-wrap">
            <span class="cm-context-kicker">صورة جاهزة للإرسال</span>
            <span class="cm-context-body">أضف تعليقاً اختيارياً أو اضغط إرسال الآن.</span>
          </div>
        </div>
        <button type="button" class="cm-head-icon-btn" style="width:32px;height:32px;border-radius:50%;" data-cm-comp="clear-media" aria-label="إزالة الصورة">
          ${iconHtml('x', 'hp-icon hp-icon-sm')}
        </button>
      `;
      renderIcons(bar);
      return;
    }

    if (composerReply) {
      bar.innerHTML = `
        <div class="cm-context-preview">
          <div class="cm-context-text-wrap">
            <span class="cm-context-kicker">رد على ${escapeHtml(composerReply.senderName)}</span>
            <span class="cm-context-body">${escapeHtml(composerReply.text || 'صورة مرفقة')}</span>
          </div>
        </div>
        <button type="button" class="cm-head-icon-btn" style="width:32px;height:32px;border-radius:50%;" data-cm-comp="clear-reply" aria-label="إلغاء الرد">
          ${iconHtml('x', 'hp-icon hp-icon-sm')}
        </button>
      `;
      renderIcons(bar);
    }
  };

  const renderLightboxOnly = () => {
    const lb = container.querySelector('[data-cm-lightbox]');
    if (!(lb instanceof HTMLElement)) return;
    lb.hidden = !lightboxUrl;
    if (!lightboxUrl) {
      lb.innerHTML = '';
      return;
    }
    lb.innerHTML = `
      <button type="button" class="cm-lightbox-close" data-cm-lightbox-close aria-label="إغلاق">
        ${iconHtml('x', 'hp-icon')}
      </button>
      <img src="${escapeAttr(lightboxUrl)}" alt="">
    `;
    renderIcons(lb);
  };

  const renderRoomWorkspace = (room) => {
    currentMode = 'room';

    if (!room) {
      if (isLoadingRooms) {
        setRoomFullScreenChrome(true);
        container.innerHTML = `
          <div class="cm-room" style="justify-content:center;align-items:center;padding:24px;">
            <div class="cm-skeleton" style="width:min(100%,380px);height:110px;"></div>
          </div>
        `;
        return;
      }
      selectedRoomId = '';
      renderInboxShell();
      return;
    }

    setRoomFullScreenChrome(true);

    // إذا كانت نفس الغرفة مركّبة بالفعل، نحدّث الرأس فقط دون لمس مربع الكتابة
    if (mountedRoomId === room.id && container.querySelector('[data-cm-room-head]')) {
      renderRoomHeaderOnly(room);
      return;
    }

    mountedRoomId = room.id;
    composerText = '';
    composerUrgent = false;
    composerReply = null;
    composerMediaUrl = '';
    isUploadingMedia = false;

    container.innerHTML = `
      <div class="cm-room">
        <header class="cm-room-head" data-cm-room-head></header>
        <div class="cm-pinned-bar" data-cm-pinned-bar hidden role="button" tabindex="0"></div>
        <main class="cm-messages" data-cm-messages-scroll></main>

        <footer class="cm-composer-wrap">
          <div class="cm-context-bar" data-cm-context-bar hidden></div>

          <div class="cm-composer-row">
            <div class="cm-composer-pill" data-cm-composer-pill>
              <button
                type="button"
                class="cm-comp-tool"
                data-cm-comp="pick-photo"
                title="إرفاق صورة"
                aria-label="إرفاق صورة"
              >
                ${iconHtml('image-plus', 'hp-icon')}
              </button>

              <textarea
                id="cm-comp-input"
                class="cm-comp-input"
                rows="1"
                placeholder="اكتب رسالة سرية..."
              ></textarea>

              <button
                type="button"
                class="cm-comp-tool"
                data-cm-comp="toggle-urgent"
                title="وسم الرسالة كعاجلة"
                aria-label="رسالة عاجلة"
              >
                ${iconHtml('zap', 'hp-icon')}
              </button>
            </div>

            <button
              type="button"
              class="cm-send-btn"
              data-cm-comp="send"
              aria-label="إرسال الرسالة"
              disabled
            >
              ${iconHtml('send', 'hp-icon')}
            </button>
          </div>
        </footer>

        <div class="cm-sheet-backdrop" data-cm-sheet-backdrop hidden></div>
        <div class="cm-lightbox" data-cm-lightbox hidden></div>
        <input type="file" id="cm-photo-file" accept="image/*" hidden>
      </div>
    `;

    renderIcons(container);
    renderRoomHeaderOnly(room);
    renderPinnedBarOnly();
    renderComposerContextOnly();
    renderSheetUI();
    attachMessagesListener(room.id);
    markSecretRoomAsRead(room.id);
  };

  // ===========================================================================
  // 5. الأوراق السفلية: محادثة جديدة (فردية / جماعية) + تفاصيل الغرفة
  // ===========================================================================

  const loadContactsIfNeeded = async () => {
    if (contactsCache || isLoadingContacts) return;
    isLoadingContacts = true;
    if (activeSheet === 'new-chat') renderSheetUI();
    try {
      contactsCache = await listChatEligibleContacts();
    } catch {
      contactsCache = [];
    } finally {
      isLoadingContacts = false;
      if (!disposed && activeSheet === 'new-chat') renderSheetUI();
    }
  };

  const openNewChatSheet = async () => {
    activeSheet = 'new-chat';
    newChatMode = 'direct';
    contactQuery = '';
    selectedGroupUids = new Set();
    groupTitleDraft = '';
    groupDescDraft = '';
    renderSheetUI();
    await loadContactsIfNeeded();
  };

  const openRoomInfoSheet = () => {
    activeSheet = 'room-info';
    renderSheetUI();
  };

  const closeSheet = () => {
    activeSheet = '';
    renderSheetUI();
  };

  const renderSheetUI = () => {
    const backdrop = container.querySelector('[data-cm-sheet-backdrop]');
    if (!backdrop) return;

    backdrop.hidden = !activeSheet;
    if (!activeSheet) {
      backdrop.innerHTML = '';
      return;
    }

    if (activeSheet === 'new-chat') {
      const q = contactQuery.trim().toLowerCase();
      const list = Array.isArray(contactsCache)
        ? contactsCache.filter((c) => {
            if (!q) return true;
            return (
              c.displayName.toLowerCase().includes(q) ||
              c.jobTitle.toLowerCase().includes(q)
            );
          })
        : [];

      backdrop.innerHTML = `
        <div class="cm-sheet" role="dialog" aria-modal="true">
          <div class="cm-sheet-handle" aria-hidden="true"></div>
          <div class="cm-sheet-head">
            <span class="cm-sheet-title">
              ${iconHtml('message-square-plus', 'hp-icon hp-icon-sm')}
              <span>بدء مراسلة سرية جديدة</span>
            </span>
            <button type="button" class="cm-head-icon-btn" style="width:34px;height:34px;" data-cm-sheet-close aria-label="إغلاق">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="cm-sheet-body">
            <div class="cm-tabs">
              <button type="button" class="cm-tab ${
                newChatMode === 'direct' ? 'is-active' : ''
              }" data-cm-new-mode="direct">
                ${iconHtml('user', 'hp-icon hp-icon-sm')}
                <span>محادثة فردية</span>
              </button>
              <button type="button" class="cm-tab ${
                newChatMode === 'group' ? 'is-active' : ''
              }" data-cm-new-mode="group">
                ${iconHtml('users', 'hp-icon hp-icon-sm')}
                <span>غرفة جماعية خاصة (${selectedGroupUids.size})</span>
              </button>
            </div>

            ${
              newChatMode === 'group'
                ? `
                  <div class="cm-field">
                    <label class="cm-label" for="cm-g-title">اسم الغرفة السرية *</label>
                    <input id="cm-g-title" type="text" class="cm-input" maxlength="80" value="${escapeAttr(
                      groupTitleDraft
                    )}" placeholder="مثال: غرفة تحقيق السيول — الحجرية">
                  </div>
                  <div class="cm-field">
                    <label class="cm-label" for="cm-g-desc">وصف مختصر (اختياري)</label>
                    <input id="cm-g-desc" type="text" class="cm-input" maxlength="180" value="${escapeAttr(
                      groupDescDraft
                    )}" placeholder="الغرض من الغرفة السرية...">
                  </div>
                `
                : ''
            }

            <div class="cm-search-wrap">
              <span class="cm-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
              <input
                id="cm-contact-search"
                type="search"
                class="cm-search-input"
                value="${escapeAttr(contactQuery)}"
                placeholder="ابحث عن زميل من الكادر..."
                autocomplete="off"
              >
            </div>

            ${
              isLoadingContacts
                ? '<div class="cm-skeleton" style="height:68px;"></div>'
                : list.length === 0
                ? '<div style="text-align:center;padding:18px;color:var(--hp-ink-muted);font-size:0.84rem;">لا يوجد زملاء نشطون متاحون حالياً.</div>'
                : `
                  <div class="cm-contact-list">
                    ${list
                      .map((c) => {
                        const isPicked = selectedGroupUids.has(c.uid);
                        return `
                          <div
                            class="cm-contact-row ${isPicked ? 'is-selected' : ''}"
                            data-cm-pick-contact="${escapeAttr(c.uid)}"
                            role="button"
                            tabindex="0"
                          >
                            <div class="cm-contact-info">
                              <span class="cm-avatar is-sm">
                                ${
                                  c.photoUrl
                                    ? `<img src="${escapeAttr(c.photoUrl)}" alt="">`
                                    : escapeHtml(getArabicInitials(c.displayName))
                                }
                              </span>
                              <div style="min-width:0;">
                                <div class="cm-contact-name">${escapeHtml(c.displayName)}</div>
                                <div class="cm-contact-sub">
                                  ${escapeHtml(c.jobTitle || 'عضو كادر')}
                                  ${
                                    c.hasChatPerm
                                      ? ' • مخوّل للمراسلات'
                                      : ' • يحتاج تفعيل صلاحية المراسلات'
                                  }
                                </div>
                              </div>
                            </div>
                            ${
                              newChatMode === 'group'
                                ? iconHtml(
                                    isPicked ? 'check-circle-2' : 'circle',
                                    'hp-icon hp-icon-sm'
                                  )
                                : iconHtml('chevron-left', 'hp-icon hp-icon-sm')
                            }
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                `
            }
          </div>

          ${
            newChatMode === 'group'
              ? `
                <div class="cm-sheet-foot">
                  <button type="button" class="cm-pill-btn" data-cm-sheet-close>إلغاء</button>
                  <button type="button" class="cm-pill-btn is-primary" data-cm-create-group ${
                    busyKey === 'create-group' ? 'disabled' : ''
                  }>
                    ${iconHtml('check', 'hp-icon hp-icon-sm')}
                    <span>إنشاء الغرفة الآن</span>
                  </button>
                </div>
              `
              : ''
          }
        </div>
      `;
      renderIcons(backdrop);
      return;
    }

    if (activeSheet === 'room-info') {
      const room = getSelectedRoom();
      if (!room) {
        closeSheet();
        return;
      }

      const canDeleteRoom = actorIsAdmin || room.createdByUid === myUid;

      backdrop.innerHTML = `
        <div class="cm-sheet" role="dialog" aria-modal="true">
          <div class="cm-sheet-handle" aria-hidden="true"></div>
          <div class="cm-sheet-head">
            <span class="cm-sheet-title">
              ${iconHtml('shield-check', 'hp-icon hp-icon-sm')}
              <span>تفاصيل المحادثة السرية</span>
            </span>
            <button type="button" class="cm-head-icon-btn" style="width:34px;height:34px;" data-cm-sheet-close aria-label="إغلاق">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="cm-sheet-body">
            <div style="display:flex;align-items:center;gap:12px;">
              <span class="cm-avatar ${room.type === 'group' ? 'is-group' : ''}">
                ${
                  room.type === 'group'
                    ? iconHtml('users', 'hp-icon')
                    : room.peerPhoto
                    ? `<img src="${escapeAttr(room.peerPhoto)}" alt="">`
                    : escapeHtml(getArabicInitials(room.title))
                }
              </span>
              <div style="min-width:0;">
                <div class="cm-room-name">${escapeHtml(room.title)}</div>
                <div class="cm-contact-sub">${
                  room.description
                    ? escapeHtml(room.description)
                    : room.type === 'group'
                    ? `غرفة سرية جماعية (${room.participantUids.length} أعضاء)`
                    : 'محادثة فردية سرية'
                }</div>
              </div>
            </div>

            <div class="cm-field">
              <span class="cm-label">الأعضاء المشاركون (${room.participantUids.length})</span>
              <div class="cm-contact-list">
                ${room.participantUids
                  .map((uid) => {
                    const name = room.participantNames?.[uid] || 'عضو كادر';
                    const photo = room.participantPhotos?.[uid] || '';
                    return `
                      <div class="cm-contact-row" style="cursor:default;">
                        <div class="cm-contact-info">
                          <span class="cm-avatar is-sm">
                            ${
                              photo
                                ? `<img src="${escapeAttr(photo)}" alt="">`
                                : escapeHtml(getArabicInitials(name))
                            }
                          </span>
                          <div class="cm-contact-name">${escapeHtml(name)}${
                      uid === myUid ? ' (أنت)' : ''
                    }</div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>

            ${
              canDeleteRoom
                ? `
                  <button
                    type="button"
                    class="cm-pill-btn"
                    style="color:#dc2626;border-color:rgba(220,38,38,0.28);background:#fef2f2;width:100%;"
                    data-cm-room-op="delete-room"
                  >
                    ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                    <span>حذف المحادثة نهائياً</span>
                  </button>
                `
                : ''
            }
          </div>
        </div>
      `;
      renderIcons(backdrop);
    }
  };

  // ===========================================================================
  // 6. التنقل والإرسال ومعالجة الأحداث
  // ===========================================================================

  const openRoom = (roomId) => {
    const found = rooms.find((r) => r.id === roomId);
    if (!found) return;
    savedScrollY = window.scrollY || 0;
    selectedRoomId = found.id;
    renderRoomWorkspace(found);
  };

  const closeRoom = () => {
    selectedRoomId = '';
    mountedRoomId = '';
    activeSheet = '';
    lightboxUrl = '';
    detachMessagesListener();
    setRoomFullScreenChrome(false);
    renderInboxShell();
    window.requestAnimationFrame(() => window.scrollTo(0, savedScrollY));
  };

  const handleSendMessage = async () => {
    const room = getSelectedRoom();
    if (!room || busyKey === 'send' || isUploadingMedia) return;
    if (!composerText.trim() && !composerMediaUrl) return;

    const sendBtn = container.querySelector('[data-cm-comp="send"]');
    busyKey = 'send';
    renderComposerContextOnly();

    const textToSend = composerText;
    const mediaToSend = composerMediaUrl;
    const urgentToSend = composerUrgent;
    const replyToSend = composerReply;

    // تفريغ فوري لإحساس إرسال لحظي كواتساب
    composerText = '';
    composerMediaUrl = '';
    composerUrgent = false;
    composerReply = null;

    const inputEl = container.querySelector('#cm-comp-input');
    if (inputEl instanceof HTMLTextAreaElement) {
      inputEl.value = '';
      inputEl.style.height = 'auto';
    }
    renderComposerContextOnly();

    try {
      await sendSecretMessage(room.id, {
        text: textToSend,
        type: urgentToSend ? CHAT_MESSAGE_TYPES.URGENT : CHAT_MESSAGE_TYPES.TEXT,
        mediaUrl: mediaToSend,
        replyTo: replyToSend,
      });
      scrollMessagesToBottom(true);
    } catch (err) {
      // استعادة النص في حال فشل الإرسال
      composerText = textToSend;
      composerMediaUrl = mediaToSend;
      composerUrgent = urgentToSend;
      composerReply = replyToSend;
      if (inputEl instanceof HTMLTextAreaElement) inputEl.value = textToSend;
      if (!disposed) {
        showToast(err?.message || 'تعذّر إرسال الرسالة.', { type: 'error' });
      }
    } finally {
      busyKey = '';
      if (!disposed) {
        if (sendBtn instanceof HTMLButtonElement) setButtonBusy(sendBtn, false);
        renderComposerContextOnly();
      }
    }
  };

  // الرسم المبدئي والاشتراك اللحظي في الغرف
  if (selectedRoomId) renderRoomWorkspace(null);
  else renderInboxShell();

  const unsubRooms = subscribeSecretChatRooms({
    onData: (list) => {
      if (disposed) return;
      isLoadingRooms = false;
      roomsError = '';
      rooms = list;
      searchIndex.updateItems(rooms);

      if (selectedRoomId) {
        const cur = getSelectedRoom();
        if (cur) renderRoomWorkspace(cur);
        else {
          selectedRoomId = '';
          renderInboxShell();
        }
      } else {
        renderInboxBodyOnly();
      }
    },
    onError: (err) => {
      if (disposed) return;
      isLoadingRooms = false;
      roomsError = err?.message || 'تعذّر قراءة قائمة المراسلات السرية.';
      if (selectedRoomId) {
        selectedRoomId = '';
        renderInboxShell();
      } else {
        renderInboxBodyOnly();
      }
    },
  });

  // ===========================================================================
  // 7. ربط أحداث الإدخال ولوحة المفاتيح والملفات والنقر
  // ===========================================================================

  const onInput = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.id === 'cm-search' && t instanceof HTMLInputElement) {
      searchQuery = t.value;
      renderInboxBodyOnly();
      return;
    }

    if (t.id === 'cm-contact-search' && t instanceof HTMLInputElement) {
      contactQuery = t.value;
      renderSheetUI();
      const inp = container.querySelector('#cm-contact-search');
      if (inp instanceof HTMLInputElement) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
      return;
    }

    if (t.id === 'cm-g-title' && t instanceof HTMLInputElement) {
      groupTitleDraft = t.value;
      return;
    }

    if (t.id === 'cm-g-desc' && t instanceof HTMLInputElement) {
      groupDescDraft = t.value;
      return;
    }

    if (t.id === 'cm-comp-input' && t instanceof HTMLTextAreaElement) {
      composerText = t.value;
      t.style.height = 'auto';
      t.style.height = `${Math.min(120, Math.max(40, t.scrollHeight))}px`;
      renderComposerContextOnly();
    }
  };

  const onKeydown = (event) => {
    const t = event.target;
    if (
      t instanceof HTMLTextAreaElement &&
      t.id === 'cm-comp-input' &&
      event.key === 'Enter' &&
      !event.shiftKey &&
      window.innerWidth >= 820
    ) {
      event.preventDefault();
      handleSendMessage();
    }
  };

  const onChange = async (event) => {
    const t = event.target;
    if (!(t instanceof HTMLInputElement) || t.id !== 'cm-photo-file') return;
    const file = t.files?.[0];
    t.value = '';
    if (!file) return;

    isUploadingMedia = true;
    renderComposerContextOnly();
    try {
      const up = await uploadChatPhotoFile(file);
      if (!disposed) {
        composerMediaUrl = up.url;
        showToast('تم تجهيز الصورة وجاهزة للإرسال.', { type: 'success', duration: 2200 });
      }
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع الصورة.', { type: 'error' });
      }
    } finally {
      isUploadingMedia = false;
      if (!disposed) renderComposerContextOnly();
    }
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    // 1) عارض الصور المكبّر
    if (el.hasAttribute('data-cm-lightbox') || el.closest('[data-cm-lightbox-close]')) {
      lightboxUrl = '';
      renderLightboxOnly();
      return;
    }

    const zoomEl = el.closest('[data-cm-zoom-img]');
    if (zoomEl instanceof HTMLElement) {
      event.stopPropagation();
      lightboxUrl = zoomEl.getAttribute('data-cm-zoom-img') || '';
      renderLightboxOnly();
      return;
    }

    // 2) إغلاق الورقة السفلية
    if (el.hasAttribute('data-cm-sheet-backdrop') || el.closest('[data-cm-sheet-close]')) {
      closeSheet();
      return;
    }

    // 3) القائمة الرئيسية للمحادثات
    const openRoomCard = el.closest('[data-cm-open-room]');
    if (openRoomCard instanceof HTMLElement) {
      openRoom(openRoomCard.getAttribute('data-cm-open-room') || '');
      return;
    }

    const tabBtn = el.closest('[data-cm-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const next = tabBtn.getAttribute('data-cm-tab') || 'all';
      if (next !== activeTab) {
        activeTab = next;
        renderInboxBodyOnly();
      }
      return;
    }

    const actBtn = el.closest('[data-cm-action]');
    if (actBtn instanceof HTMLButtonElement) {
      const act = actBtn.getAttribute('data-cm-action');
      if (act === 'open-new-chat') {
        await openNewChatSheet();
      } else if (act === 'clear-search') {
        searchQuery = '';
        const inp = container.querySelector('#cm-search');
        if (inp instanceof HTMLInputElement) {
          inp.value = '';
          inp.focus();
        }
        renderInboxBodyOnly();
      } else if (act === 'reset-filters') {
        searchQuery = '';
        activeTab = 'all';
        renderInboxShell();
      }
      return;
    }

    // 4) نافذة إنشاء محادثة جديدة (فردية أو جماعية)
    const modeBtn = el.closest('[data-cm-new-mode]');
    if (modeBtn instanceof HTMLButtonElement) {
      newChatMode = modeBtn.getAttribute('data-cm-new-mode') === 'group' ? 'group' : 'direct';
      renderSheetUI();
      return;
    }

    const contactRow = el.closest('[data-cm-pick-contact]');
    if (contactRow instanceof HTMLElement && Array.isArray(contactsCache)) {
      const uid = contactRow.getAttribute('data-cm-pick-contact') || '';
      const contact = contactsCache.find((c) => c.uid === uid);
      if (!contact) return;

      if (newChatMode === 'group') {
        if (selectedGroupUids.has(uid)) selectedGroupUids.delete(uid);
        else selectedGroupUids.add(uid);
        renderSheetUI();
        return;
      }

      try {
        const res = await createOrOpenDirectChat(contact);
        if (!disposed && res.roomId) {
          closeSheet();
          selectedRoomId = res.roomId;
          const found = getSelectedRoom();
          if (found) renderRoomWorkspace(found);
          else renderRoomWorkspace(null);
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر فتح المحادثة الفردية.', { type: 'error' });
        }
      }
      return;
    }

    const createGroupBtn = el.closest('[data-cm-create-group]');
    if (createGroupBtn instanceof HTMLButtonElement && Array.isArray(contactsCache)) {
      const picked = contactsCache.filter((c) => selectedGroupUids.has(c.uid));
      busyKey = 'create-group';
      setButtonBusy(createGroupBtn, true, 'جارٍ الإنشاء...');
      try {
        const res = await createGroupSecretChat({
          title: groupTitleDraft,
          description: groupDescDraft,
          contacts: picked,
        });
        if (!disposed && res.roomId) {
          closeSheet();
          selectedRoomId = res.roomId;
          showToast('تم إنشاء الغرفة السرية بنجاح.', { type: 'success' });
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر إنشاء الغرفة السرية.', { type: 'error' });
        }
      } finally {
        busyKey = '';
        if (!disposed) setButtonBusy(createGroupBtn, false);
      }
      return;
    }

    // 5) القفز إلى الرسالة المثبّتة
    const jumpBar = el.closest('[data-cm-jump-msg]');
    if (jumpBar instanceof HTMLElement) {
      const mid = jumpBar.getAttribute('data-cm-jump-msg') || '';
      const targetEl = container.querySelector(`#cm-msg-${CSS.escape(mid)}`);
      if (targetEl instanceof HTMLElement) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    // 6) إجراءات الرسائل (رد / نسخ / تثبيت / حذف)
    const msgOpBtn = el.closest('[data-cm-msg-op]');
    if (msgOpBtn instanceof HTMLButtonElement) {
      event.stopPropagation();
      const raw = msgOpBtn.getAttribute('data-cm-msg-op') || '';
      const sep = raw.indexOf(':');
      if (sep <= 0) return;
      const op = raw.slice(0, sep);
      const mid = raw.slice(sep + 1);
      const msg = roomMessages.find((m) => m.id === mid);
      const room = getSelectedRoom();
      if (!msg || !room) return;

      activeMessageMenuId = '';

      if (op === 'reply') {
        composerReply = {
          id: msg.id,
          senderName: msg.senderName,
          text: msg.text || 'صورة مرفقة',
        };
        renderMessagesListOnly();
        renderComposerContextOnly();
        container.querySelector('#cm-comp-input')?.focus();
      } else if (op === 'copy') {
        renderMessagesListOnly();
        await copyToClipboard(msg.text, 'تم نسخ نص الرسالة.');
      } else if (op === 'pin') {
        renderMessagesListOnly();
        try {
          await togglePinSecretMessage(room.id, msg.id, !msg.isPinned);
          showToast(!msg.isPinned ? 'تم تثبيت الرسالة في أعلى الغرفة.' : 'تم إلغاء التثبيت.', {
            type: 'info',
          });
        } catch (err) {
          showToast(err?.message || 'تعذّر تحديث التثبيت.', { type: 'error' });
        }
      } else if (op === 'delete') {
        renderMessagesListOnly();
        const ok = await confirmModal({
          title: 'حذف الرسالة السرية',
          icon: 'trash-2',
          tone: 'danger',
          message: 'سيتم مسح محتوى هذه الرسالة لدى جميع أطراف المحادثة. هل أنت متأكد؟',
          confirmText: 'حذف الرسالة',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        try {
          await deleteSecretMessage(room.id, msg.id);
        } catch (err) {
          showToast(err?.message || 'تعذّر حذف الرسالة.', { type: 'error' });
        }
      }
      return;
    }

    const msgTap = el.closest('[data-cm-msg-tap]');
    if (msgTap instanceof HTMLElement) {
      const mid = msgTap.getAttribute('data-cm-msg-tap') || '';
      activeMessageMenuId = activeMessageMenuId === mid ? '' : mid;
      renderMessagesListOnly();
      return;
    }

    // 7) إجراءات شريط الإرسال السفلي (واتساب العصري)
    const compBtn = el.closest('[data-cm-comp]');
    if (compBtn instanceof HTMLButtonElement) {
      const op = compBtn.getAttribute('data-cm-comp');
      if (op === 'pick-photo') {
        container.querySelector('#cm-photo-file')?.click();
      } else if (op === 'toggle-urgent') {
        composerUrgent = !composerUrgent;
        renderComposerContextOnly();
      } else if (op === 'clear-media') {
        composerMediaUrl = '';
        renderComposerContextOnly();
      } else if (op === 'clear-reply') {
        composerReply = null;
        renderComposerContextOnly();
      } else if (op === 'send') {
        await handleSendMessage();
      }
      return;
    }

    // 8) إجراءات رأس وتفاصيل الغرفة
    const roomOpEl = el.closest('[data-cm-room-op]');
    if (roomOpEl instanceof HTMLElement) {
      const op = roomOpEl.getAttribute('data-cm-room-op');
      const room = getSelectedRoom();
      if (op === 'back') {
        closeRoom();
        return;
      }
      if (!room) return;

      if (op === 'info') {
        openRoomInfoSheet();
      } else if (op === 'toggle-pin-room') {
        try {
          await toggleSecretRoomFlag(room.id, 'pinnedBy', !room.isPinned);
          showToast(!room.isPinned ? 'تم تثبيت المحادثة بالأعلى.' : 'تم إلغاء التثبيت.', {
            type: 'info',
          });
        } catch (err) {
          showToast(err?.message || 'تعذّر التحديث.', { type: 'error' });
        }
      } else if (op === 'toggle-mute-room') {
        try {
          await toggleSecretRoomFlag(room.id, 'mutedBy', !room.isMuted);
          showToast(!room.isMuted ? 'تم كتم تنبيهات هذه المحادثة.' : 'تم تفعيل التنبيهات.', {
            type: 'info',
          });
        } catch (err) {
          showToast(err?.message || 'تعذّر التحديث.', { type: 'error' });
        }
      } else if (op === 'delete-room') {
        const ok = await confirmModal({
          title: 'حذف المحادثة السرية نهائياً',
          icon: 'trash-2',
          tone: 'danger',
          message: `سيتم حذف محادثة «${room.title}» نهائياً من النظام. هل أنت متأكد؟`,
          confirmText: 'حذف نهائي',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        try {
          await deleteSecretChatRoom(room.id);
          showToast('تم حذف المحادثة السرية.', { type: 'info' });
          closeRoom();
        } catch (err) {
          showToast(err?.message || 'تعذّر حذف المحادثة.', { type: 'error' });
        }
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('keydown', onKeydown);
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    detachMessagesListener();
    if (typeof unsubRooms === 'function') unsubRooms();
    setRoomFullScreenChrome(false);
    container.removeEventListener('input', onInput);
    container.removeEventListener('keydown', onKeydown);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderChatView;

// === END OF js/views/chat/chat.js ===
