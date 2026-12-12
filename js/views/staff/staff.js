// =============================================================================
// شاشة «إدارة الكادر والصلاحيات والحوكمة» — استوديو حجرية برس (Hujariya Press)
// إضافة الأعضاء عبر دعوة البريد الإلكتروني + التفعيل التلقائي عبر Google (بدون UID)
// دليل الكادر بالبحث الذكي + استوديو حوكمة العضو + مصفوفة الصلاحيات الفردية
// إدارة جلسات الأجهزة والطرد عن بُعد + سجل التدقيق الأمني + تأكيدات التجميد والحذف
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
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
  promptModal,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import {
  STAFF_ROLES,
  STAFF_ROLE_OPTIONS,
  STAFF_STATUSES,
  buildDefaultPermissionsForRole,
  buildStaffWelcomeMessage,
  canAccessStaffGovernance,
  canAssignRole,
  canDeleteTargetMember,
  canEditTargetMember,
  createStaffMember,
  deleteStaffMember,
  getAllPermissionDefinitions,
  getRoleDisplayMeta,
  isPendingInviteMember,
  isRootMember,
  revokeAllStaffSessions,
  revokeStaffSession,
  setStaffAccountStatus,
  setStaffForceReview,
  subscribeStaffAuditLogs,
  subscribeStaffList,
  subscribeStaffSessions,
  updateStaffGovernance,
} from '../../services/staff-service.js';
import { clearAdaptiveDock, setAdaptiveDock } from '../../shell/dock.js';

const DOCK_ID = 'staff-studio';

// =============================================================================
// 1. تحميل التنسيقات والأدوات المساعدة
// =============================================================================

function ensureStaffStylesheet() {
  if (document.getElementById('hp-staff-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-staff-css';
  link.rel = 'stylesheet';
  link.href = './css/staff.css';
  document.head.appendChild(link);
}

function getArabicInitials(name = '') {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ع';
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0] || ''}${parts[1][0] || ''}`;
}

function getRolePillClass(roleId) {
  if (roleId === STAFF_ROLES.DEVELOPER) return '';
  if (roleId === STAFF_ROLES.MANAGING_EDITOR) return '';
  if (roleId === STAFF_ROLES.EDITOR) return 'is-info';
  return 'is-neutral';
}

function buildWhatsAppShareUrl(message = '', phoneRaw = '') {
  const digits = String(phoneRaw || '').replace(/[^\d]/g, '');
  const encoded = encodeURIComponent(String(message || ''));
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function createEmptyNewMemberDraft() {
  return {
    email: '',
    displayName: '',
    jobTitle: '',
    whatsapp: '',
    bio: '',
    role: STAFF_ROLES.CORRESPONDENT,
    forceReview: false,
    publicWriterEnabled: false,
  };
}

function buildEditDraftFromMember(member) {
  return {
    displayName: member.displayName || '',
    jobTitle: member.jobTitle || '',
    whatsapp: member.whatsapp || '',
    bio: member.bio || '',
    role: member.role || STAFF_ROLES.CORRESPONDENT,
    forceReview: Boolean(member.forceReview),
    publicWriterEnabled: Boolean(member.publicWriterEnabled),
    permissions: { ...(member.permissions || {}) },
  };
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «إدارة الكادر والصلاحيات»
// =============================================================================

export async function renderStaffView(container, params = {}) {
  if (!container) return () => {};
  ensureStaffStylesheet();

  const initState = appState.getState();
  if (!canAccessStaffGovernance(initState)) {
    container.innerHTML = `
      <div class="stf-page">
        <div class="stf-empty">
          <span class="stf-empty-icon">${iconHtml('shield-alert', 'hp-icon hp-icon-lg')}</span>
          <h3>قسم محصور بإدارة الكادر والصلاحيات</h3>
          <p>لا يملك حسابك حالياً صلاحية الدخول إلى لوحة حوكمة الكادر والصلاحيات.</p>
          <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-stf-goto-home>
            ${iconHtml('home', 'hp-icon hp-icon-sm')}
            <span>العودة لغرفة الأخبار</span>
          </button>
        </div>
      </div>
    `;
    renderIcons(container);
    const onDeniedClick = (ev) => {
      if (ev.target instanceof Element && ev.target.closest('[data-stf-goto-home]')) {
        navigateTo('dashboard');
      }
    };
    container.addEventListener('click', onDeniedClick);
    return () => container.removeEventListener('click', onDeniedClick);
  }

  let disposed = false;
  let isLoading = true;
  let loadError = '';
  let staffList = [];
  let auditLogs = [];

  let activeTab = 'all'; // all | active | pending | frozen | admins | review | audit
  let searchQuery = '';
  let selectedUid = String(params?.uid || params?.memberId || '').trim();
  let mountedStudioUid = '';
  let savedScrollY = 0;
  let currentMode = ''; // 'list' | 'studio'
  let busyKey = '';

  // مسودة تعديل العضو داخل استوديو الحوكمة (معزولة عن المزامنة الحية)
  let editDraft = null;
  let hasUnsavedDraft = false;

  // اشتراك جلسات الأجهزة للعضو المفتوح
  let memberSessions = [];
  let isLoadingSessions = false;
  let unsubSessions = null;

  // الأوراق السفلية: إضافة عضو جديد + شاشة نجاح الدعوة الجاهزة للواتساب
  let activeSheet = ''; // '' | 'create' | 'invite-ready'
  let createDraft = createEmptyNewMemberDraft();
  let lastCreatedInvite = null; // { uid, member, inviteMessage }

  const actorUid = initState.auth?.user?.uid || '';
  const actorIsAdmin = appState.isAdmin(initState);
  const allPermDefs = getAllPermissionDefinitions();

  const searchIndex = createSmartSearchIndex([], {
    fields: [
      { key: 'displayName', weight: 3.8 },
      { key: 'email', weight: 3.2 },
      { key: 'jobTitle', weight: 2.4 },
      { key: 'roleLabel', weight: 2.0 },
      { key: 'whatsapp', weight: 1.6 },
    ],
    pinnedKey: 'isRoot',
  });

  const getSelectedMember = () =>
    selectedUid ? staffList.find((m) => m.uid === selectedUid) || null : null;

  const computeCounts = () => {
    const c = { all: staffList.length, active: 0, pending: 0, frozen: 0, admins: 0, review: 0 };
    for (const m of staffList) {
      if (isPendingInviteMember(m)) c.pending += 1;
      else if (m.status === STAFF_STATUSES.ACTIVE) c.active += 1;
      else c.frozen += 1;

      if (m.role === STAFF_ROLES.DEVELOPER || m.role === STAFF_ROLES.MANAGING_EDITOR) {
        c.admins += 1;
      }
      if (m.forceReview) c.review += 1;
    }
    return c;
  };

  const getFilteredStaff = () => {
    const base = searchQuery.trim() ? searchIndex.search(searchQuery) : staffList;
    if (activeTab === 'active') {
      return base.filter((m) => !isPendingInviteMember(m) && m.status === STAFF_STATUSES.ACTIVE);
    }
    if (activeTab === 'pending') {
      return base.filter((m) => isPendingInviteMember(m));
    }
    if (activeTab === 'frozen') {
      return base.filter((m) => !isPendingInviteMember(m) && m.status === STAFF_STATUSES.FROZEN);
    }
    if (activeTab === 'admins') {
      return base.filter(
        (m) => m.role === STAFF_ROLES.DEVELOPER || m.role === STAFF_ROLES.MANAGING_EDITOR
      );
    }
    if (activeTab === 'review') return base.filter((m) => m.forceReview);
    return base;
  };

  const detachSessionsListener = () => {
    if (typeof unsubSessions === 'function') {
      try {
        unsubSessions();
      } catch {
        // تجاهل
      }
      unsubSessions = null;
    }
  };

  const attachSessionsListener = (member) => {
    detachSessionsListener();
    memberSessions = [];
    if (!member || isPendingInviteMember(member) || (!actorIsAdmin && member.uid !== actorUid)) {
      renderSessionsHostOnly();
      return;
    }

    isLoadingSessions = true;
    renderSessionsHostOnly();

    unsubSessions = subscribeStaffSessions(member.uid, {
      onData: (list) => {
        if (disposed || selectedUid !== member.uid) return;
        isLoadingSessions = false;
        memberSessions = list;
        renderSessionsHostOnly();
      },
      onError: () => {
        if (disposed || selectedUid !== member.uid) return;
        isLoadingSessions = false;
        memberSessions = [];
        renderSessionsHostOnly();
      },
    });
  };

  // ===========================================================================
  // 3. الشريط السفلي المتكيّف داخل استوديو حوكمة العضو
  // ===========================================================================

  const syncDockForStudio = (member) => {
    if (!member || disposed) {
      clearAdaptiveDock(DOCK_ID);
      return;
    }

    const canEdit = canEditTargetMember(member);
    const isPending = isPendingInviteMember(member);
    const isFrozen = !isPending && member.status === STAFF_STATUSES.FROZEN;
    const canToggleStatus = canEdit && !isRootMember(member) && !isPending && member.uid !== actorUid;

    const middleItems = [
      {
        id: 'copy-welcome',
        label: isPending ? 'نسخ الدعوة' : 'رسالة ترحيب',
        icon: isPending ? 'send' : 'copy',
        variant: 'soft',
      },
    ];

    if (canToggleStatus) {
      middleItems.push({
        id: 'toggle-status',
        label: isFrozen ? 'تنشيط' : 'تجميد',
        icon: isFrozen ? 'user-check' : 'user-x',
        variant: 'ghost',
      });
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
      pinnedEnd: canEdit
        ? [
            {
              id: 'save',
              label:
                busyKey === 'save'
                  ? 'جارٍ الحفظ...'
                  : hasUnsavedDraft
                  ? 'حفظ التعديلات *'
                  : 'حفظ الحوكمة',
              icon: 'check',
              variant: 'primary',
              disabled: busyKey === 'save',
            },
          ]
        : [],
      onAction: async (actionId, btn) => {
        const latest = getSelectedMember();
        if (!latest) return;
        if (actionId === 'back') await attemptCloseStudio();
        else if (actionId === 'copy-welcome') {
          await copyToClipboard(
            buildStaffWelcomeMessage(latest),
            isPendingInviteMember(latest)
              ? 'تم نسخ رسالة الدعوة الرسمية لإرسالها عبر واتساب.'
              : 'تم نسخ رسالة الترحيب لإرسالها للعضو.'
          );
        } else if (actionId === 'toggle-status') {
          await handleToggleStatusFlow(latest, btn);
        } else if (actionId === 'save') {
          await handleSaveGovernance(latest, btn);
        }
      },
    });
  };

  // ===========================================================================
  // 4. رسم قائمة دليل الكادر وسجل التدقيق الأمني
  // ===========================================================================

  const buildStaffCardHtml = (member) => {
    const roleMeta = getRoleDisplayMeta(member.role);
    const isPending = isPendingInviteMember(member);
    const isFrozen = !isPending && member.status === STAFF_STATUSES.FROZEN;
    const isSelf = member.uid === actorUid;
    const lastSeen = isPending
      ? 'بانتظار أول دخول عبر Google'
      : member.lastLoginAt
      ? formatRelativeTimeAr(member.lastLoginAt)
      : 'لم يسجّل دخولاً بعد';

    const statusPillClass = isPending ? 'is-review' : isFrozen ? 'is-frozen' : 'is-active';
    const statusIcon = isPending ? 'clock' : isFrozen ? 'ban' : 'check-circle-2';
    const statusLabel = isPending ? 'بانتظار التفعيل' : isFrozen ? 'حساب مجمّد' : 'نشط';

    return `
      <article
        class="stf-card ${member.isRoot ? 'is-root' : ''} ${isFrozen ? 'is-frozen' : ''}"
        data-stf-open="${escapeAttr(member.uid)}"
        role="button"
        tabindex="0"
      >
        <div class="stf-card-top">
          <span class="stf-avatar ${member.isRoot ? 'is-root' : ''} ${isFrozen ? 'is-frozen' : ''}">
            ${
              member.photoUrl
                ? `<img src="${escapeAttr(member.photoUrl)}" alt="" loading="lazy">`
                : escapeHtml(getArabicInitials(member.displayName))
            }
            <span class="stf-avatar-dot" aria-hidden="true"></span>
          </span>

          <div class="stf-card-info">
            <div class="stf-card-name-row">
              <span class="stf-card-name">${escapeHtml(member.displayName)}</span>
              ${isSelf ? '<span class="stf-pill is-info">أنت</span>' : ''}
            </div>
            <span class="stf-card-email">${escapeHtml(member.email)}</span>
            ${
              member.jobTitle
                ? `<span class="stf-card-job">${escapeHtml(member.jobTitle)}</span>`
                : ''
            }
          </div>
        </div>

        <div class="stf-badges-row">
          ${
            member.isRoot
              ? `<span class="stf-pill is-root">${iconHtml('crown', 'hp-icon hp-icon-sm')}<span>المؤسس الجذري</span></span>`
              : ''
          }
          <span class="stf-pill ${getRolePillClass(member.role)}">
            ${iconHtml(roleMeta.icon, 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(roleMeta.label)}</span>
          </span>
          <span class="stf-pill ${statusPillClass}">
            ${iconHtml(statusIcon, 'hp-icon hp-icon-sm')}
            <span>${statusLabel}</span>
          </span>
          ${
            member.forceReview
              ? `<span class="stf-pill is-review">${iconHtml('shield-alert', 'hp-icon hp-icon-sm')}<span>مراجعة إلزامية</span></span>`
              : ''
          }
          ${
            member.permissions?.canUseDesigner && !member.isRoot
              ? `<span class="stf-pill">${iconHtml('image', 'hp-icon hp-icon-sm')}<span>مونتاج</span></span>`
              : ''
          }
        </div>

        <div class="stf-card-foot">
          <div class="stf-card-meta">
            <span class="stf-meta-item">
              ${iconHtml('key-round', 'hp-icon hp-icon-sm')}
              <span>${member.activePermsCount} / ${allPermDefs.length} صلاحية</span>
            </span>
            <span class="stf-meta-item">
              ${iconHtml('clock', 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(lastSeen)}</span>
            </span>
          </div>

          <div style="display:flex;align-items:center;gap:8px;">
            ${
              isPending
                ? `
                  <button
                    type="button"
                    class="hp-btn hp-btn-soft hp-btn-sm"
                    data-stf-copy-card-invite="${escapeAttr(member.uid)}"
                  >
                    ${iconHtml('copy', 'hp-icon hp-icon-sm')}
                    <span>نسخ الدعوة</span>
                  </button>
                `
                : ''
            }
            <span class="stf-open-hint">
              <span>الحوكمة</span>
              ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
            </span>
          </div>
        </div>
      </article>
    `;
  };

  const buildAuditListHtml = () => {
    if (!actorIsAdmin) {
      return `
        <div class="stf-empty">
          <span class="stf-empty-icon">${iconHtml('shield', 'hp-icon hp-icon-lg')}</span>
          <h3>سجل التدقيق محصور بالإدارة</h3>
          <p>يمكن للمطور ومدير التحرير فقط استعراض سجل الإجراءات الأمنية غير القابل للتعديل.</p>
        </div>
      `;
    }

    if (auditLogs.length === 0) {
      return `
        <div class="stf-empty">
          <span class="stf-empty-icon">${iconHtml('history', 'hp-icon hp-icon-lg')}</span>
          <h3>لا توجد أحداث مسجّلة في سجل التدقيق بعد</h3>
          <p>يُوثّق هنا تلقائياً كل إجراء إداري: دعوة عضو، تغيير دور أو صلاحية، تجميد، طرد جهاز، أو حذف.</p>
        </div>
      `;
    }

    return `
      <div class="stf-audit-list">
        ${auditLogs
          .map(
            (log) => `
              <article class="stf-audit-item ${
                log.severity === 'danger'
                  ? 'is-danger'
                  : log.severity === 'warning'
                  ? 'is-warning'
                  : ''
              }">
                <div class="stf-audit-head">
                  <span class="stf-audit-label">${escapeHtml(log.actionLabel)}</span>
                  <span class="stf-audit-time">${escapeHtml(
                    formatRelativeTimeAr(log.createdAt) || 'الآن'
                  )}</span>
                </div>
                ${
                  log.summary
                    ? `<p class="stf-audit-summary">${escapeHtml(log.summary)}</p>`
                    : ''
                }
                <div class="stf-audit-meta">
                  المنفّذ: ${escapeHtml(log.actorName)}
                  ${log.targetName ? ` • المستهدف: ${escapeHtml(log.targetName)}` : ''}
                </div>
              </article>
            `
          )
          .join('')}
      </div>
    `;
  };

  const renderListBodyOnly = () => {
    const statsHost = container.querySelector('[data-stf-stats-host]');
    const tabsHost = container.querySelector('[data-stf-tabs-host]');
    const listHost = container.querySelector('[data-stf-list-host]');
    const clearBtn = container.querySelector('[data-stf-action="clear-search"]');
    if (!listHost) return;

    if (clearBtn instanceof HTMLElement) clearBtn.hidden = !searchQuery;

    const counts = computeCounts();

    if (statsHost) {
      statsHost.innerHTML = `
        <button type="button" class="stf-stat-box ${activeTab === 'active' ? 'is-active-filter' : ''}" data-stf-tab="active">
          <span class="stf-stat-num">${counts.active}</span>
          <span class="stf-stat-label">نشطون</span>
        </button>
        <button type="button" class="stf-stat-box ${activeTab === 'pending' ? 'is-active-filter' : ''}" data-stf-tab="pending">
          <span class="stf-stat-num">${counts.pending}</span>
          <span class="stf-stat-label">بانتظار التفعيل</span>
        </button>
        <button type="button" class="stf-stat-box ${counts.frozen > 0 ? 'is-alert' : ''} ${activeTab === 'frozen' ? 'is-active-filter' : ''}" data-stf-tab="frozen">
          <span class="stf-stat-num">${counts.frozen}</span>
          <span class="stf-stat-label">مجمّدون</span>
        </button>
        <button type="button" class="stf-stat-box ${activeTab === 'all' ? 'is-active-filter' : ''}" data-stf-tab="all">
          <span class="stf-stat-num">${counts.all}</span>
          <span class="stf-stat-label">إجمالي الكادر</span>
        </button>
      `;
    }

    if (tabsHost) {
      const tabs = [
        { id: 'all', label: 'الكل', count: counts.all },
        { id: 'active', label: 'نشط', count: counts.active },
        { id: 'pending', label: 'بانتظار التفعيل', count: counts.pending },
        { id: 'frozen', label: 'مجمّد', count: counts.frozen },
        { id: 'admins', label: 'الإدارة والتطوير', count: counts.admins },
        { id: 'review', label: 'مراجعة إلزامية', count: counts.review },
        ...(actorIsAdmin ? [{ id: 'audit', label: 'سجل التدقيق', count: auditLogs.length }] : []),
      ];

      tabsHost.innerHTML = tabs
        .map(
          (t) => `
            <button
              type="button"
              role="tab"
              class="stf-tab ${activeTab === t.id ? 'is-active' : ''}"
              data-stf-tab="${escapeAttr(t.id)}"
              aria-selected="${activeTab === t.id ? 'true' : 'false'}"
            >
              <span>${escapeHtml(t.label)}</span>
              <span class="stf-tab-count">${t.count}</span>
            </button>
          `
        )
        .join('');
    }

    if (activeTab === 'audit') {
      listHost.innerHTML = buildAuditListHtml();
      renderIcons(listHost);
      return;
    }

    if (isLoading) {
      listHost.innerHTML = `
        <div class="stf-grid">
          <div class="stf-skeleton"></div>
          <div class="stf-skeleton"></div>
          <div class="stf-skeleton"></div>
        </div>
      `;
      return;
    }

    if (loadError) {
      listHost.innerHTML = `
        <div class="stf-empty">
          <span class="stf-empty-icon">${iconHtml('wifi-off', 'hp-icon hp-icon-lg')}</span>
          <h3>تعذّر تحميل دليل الكادر</h3>
          <p>${escapeHtml(loadError)}</p>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    const filtered = getFilteredStaff();
    if (filtered.length === 0) {
      const hasFilter = Boolean(searchQuery.trim() || activeTab !== 'all');
      listHost.innerHTML = `
        <div class="stf-empty">
          <span class="stf-empty-icon">${iconHtml(
            hasFilter ? 'search-x' : 'users',
            'hp-icon hp-icon-lg'
          )}</span>
          <h3>${hasFilter ? 'لا يوجد أعضاء مطابقون للتصفية' : 'لا يوجد أعضاء مسجّلون بعد'}</h3>
          <p>${
            hasFilter
              ? 'جرّب مسح عبارة البحث أو اختيار تبويب «الكل».'
              : 'أرسل دعوة بالبريد الإلكتروني لأول عضو كادر وسيتفعّل حسابه تلقائياً فور دخوله بحساب Google.'
          }</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            ${
              hasFilter
                ? `<button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-stf-action="reset-filters">${iconHtml(
                    'rotate-ccw',
                    'hp-icon hp-icon-sm'
                  )}<span>عرض الكل</span></button>`
                : ''
            }
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-stf-action="open-create">
              ${iconHtml('user-plus', 'hp-icon hp-icon-sm')}
              <span>إضافة ودعوة عضو</span>
            </button>
          </div>
        </div>
      `;
      renderIcons(listHost);
      return;
    }

    listHost.innerHTML = `<div class="stf-grid">${filtered.map(buildStaffCardHtml).join('')}</div>`;
    renderIcons(listHost);
  };

  const renderListShell = () => {
    currentMode = 'list';
    mountedStudioUid = '';
    editDraft = null;
    hasUnsavedDraft = false;
    detachSessionsListener();
    clearAdaptiveDock(DOCK_ID);

    container.innerHTML = `
      <div class="stf-page">
        <section class="stf-hero">
          <div class="stf-hero-top">
            <div class="stf-hero-title-wrap">
              <h1 class="stf-hero-title">
                ${iconHtml('users', 'hp-icon')}
                <span>الكادر والصلاحيات والحوكمة</span>
              </h1>
              <p class="stf-hero-sub">
                دعوة الصحفيين والمحررين بالبريد الإلكتروني للتفعيل التلقائي عبر Google، وتخصيص الصلاحيات ومراقبة الأجهزة.
              </p>
            </div>
            <div class="stf-hero-actions">
              <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-stf-action="open-create">
                ${iconHtml('user-plus', 'hp-icon hp-icon-sm')}
                <span>إضافة عضو</span>
              </button>
            </div>
          </div>

          <div class="stf-stats-strip" data-stf-stats-host></div>
        </section>

        <section class="stf-controls">
          <div class="stf-search-wrap">
            <span class="stf-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
            <input
              id="stf-search"
              type="search"
              class="stf-search-input"
              value="${escapeAttr(searchQuery)}"
              placeholder="بحث ذكي بالاسم، البريد الإلكتروني، المسمى الوظيفي أو الدور..."
              autocomplete="off"
            >
            <button
              type="button"
              class="stf-search-clear"
              data-stf-action="clear-search"
              aria-label="مسح البحث"
              ${searchQuery ? '' : 'hidden'}
            >
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>
          <div class="stf-tabs" role="tablist" data-stf-tabs-host></div>
        </section>

        <div data-stf-list-host></div>
        <div class="stf-sheet-backdrop" data-stf-sheet-backdrop hidden></div>
      </div>
    `;

    renderIcons(container);
    renderListBodyOnly();
    renderSheetUI();
  };

  // ===========================================================================
  // 5. استوديو حوكمة العضو (تحديث جزئي ناعم دون فقدان تركيز الحقول)
  // ===========================================================================

  const renderStudioHeaderAndActions = (member) => {
    const host = container.querySelector('[data-stf-header-host]');
    if (!host || !member) return;

    const roleMeta = getRoleDisplayMeta(member.role);
    const isPending = isPendingInviteMember(member);
    const isFrozen = !isPending && member.status === STAFF_STATUSES.FROZEN;
    const isRoot = isRootMember(member);
    const isSelf = member.uid === actorUid;
    const canEdit = canEditTargetMember(member);
    const canDelete = canDeleteTargetMember(member);
    const canFreezeToggle = canEdit && !isRoot && !isSelf && !isPending;
    const canForceReviewToggle = canEdit && !isRoot && member.role !== STAFF_ROLES.DEVELOPER;
    const isBusy = Boolean(busyKey);

    const statusPillClass = isPending ? 'is-review' : isFrozen ? 'is-frozen' : 'is-active';
    const statusIcon = isPending ? 'clock' : isFrozen ? 'ban' : 'check-circle-2';
    const statusLabel = isPending ? 'بانتظار التفعيل' : isFrozen ? 'حساب مجمّد' : 'حساب نشط';

    host.innerHTML = `
      <div class="stf-topbar">
        <button type="button" class="stf-back-btn" data-stf-studio="back">
          ${iconHtml('arrow-right', 'hp-icon hp-icon-sm')}
          <span>دليل الكادر</span>
        </button>

        <div class="stf-badges-row">
          ${
            hasUnsavedDraft
              ? `<span class="stf-pill is-review">${iconHtml('circle-dot', 'hp-icon hp-icon-sm')}<span>تعديلات غير محفوظة</span></span>`
              : ''
          }
          <span class="stf-pill ${statusPillClass}">
            ${iconHtml(statusIcon, 'hp-icon hp-icon-sm')}
            <span>${statusLabel}</span>
          </span>
        </div>
      </div>

      <section class="stf-profile-hero">
        <div class="stf-profile-header">
          <span class="stf-avatar stf-profile-avatar-lg ${isRoot ? 'is-root' : ''} ${
      isFrozen ? 'is-frozen' : ''
    }">
            ${
              member.photoUrl
                ? `<img src="${escapeAttr(member.photoUrl)}" alt="">`
                : escapeHtml(getArabicInitials(member.displayName))
            }
          </span>

          <div class="stf-profile-main">
            <h1 class="stf-profile-name">${escapeHtml(member.displayName)}</h1>
            <span class="stf-card-email">${escapeHtml(member.email)}</span>
            <div class="stf-badges-row" style="margin-top:3px;">
              ${
                isRoot
                  ? `<span class="stf-pill is-root">${iconHtml('crown', 'hp-icon hp-icon-sm')}<span>المؤسس الجذري</span></span>`
                  : ''
              }
              <span class="stf-pill ${getRolePillClass(member.role)}">
                ${iconHtml(roleMeta.icon, 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(roleMeta.label)}</span>
              </span>
              ${
                !isPending && member.passkeyEnabled
                  ? `<span class="stf-pill is-active">${iconHtml('fingerprint', 'hp-icon hp-icon-sm')}<span>بصمة مفعّلة</span></span>`
                  : ''
              }
              ${
                !isPending && member.hasPin
                  ? `<span class="stf-pill is-info">${iconHtml('key-round', 'hp-icon hp-icon-sm')}<span>رمز PIN</span></span>`
                  : ''
              }
            </div>
          </div>
        </div>

        ${
          isRoot
            ? `
              <div class="stf-alert-banner is-root">
                ${iconHtml('shield-check', 'hp-icon hp-icon-sm')}
                <span>هذا الحساب محصّن كحساب المؤسس الجذري للمنظومة؛ لا يمكن تجميده أو خفض دوره أو حذفه.</span>
              </div>
            `
            : ''
        }

        ${
          isPending
            ? `
              <div class="stf-alert-banner is-review">
                ${iconHtml('mail', 'hp-icon hp-icon-sm')}
                <span>دعوة جاهزة بانتظار أول دخول للعضو عبر حساب Google بالبريد (${escapeHtml(
                  member.email
                )}). سيتفعّل حسابه وصلاحياته تلقائياً فور دخوله دون أي خطوة إضافية منك.</span>
              </div>
            `
            : ''
        }

        ${
          isFrozen
            ? `
              <div class="stf-alert-banner is-frozen">
                ${iconHtml('ban', 'hp-icon hp-icon-sm')}
                <span>الحساب مجمّد حالياً وممنوع من الدخول للاستوديو${
                  member.freezeReason ? ` — السبب: ${escapeHtml(member.freezeReason)}` : '.'
                }</span>
              </div>
            `
            : ''
        }

        ${
          member.forceReview && !isFrozen
            ? `
              <div class="stf-alert-banner is-review">
                ${iconHtml('clipboard-check', 'hp-icon hp-icon-sm')}
                <span>وضع «المراجعة الإلزامية» مفعّل: تُحوّل جميع مواد هذا العضو إلى غرفة المراجعة ولا يمكنه النشر المباشر.</span>
              </div>
            `
            : ''
        }

        <div class="stf-actions-grid">
          ${
            canEdit
              ? `
                <button type="button" class="stf-action-tile is-primary" data-stf-studio="save" ${
                  isBusy ? 'disabled' : ''
                }>
                  ${iconHtml('check', 'hp-icon')}
                  <span>${hasUnsavedDraft ? 'حفظ التعديلات' : 'حفظ الحوكمة'}</span>
                </button>
              `
              : ''
          }

          <button type="button" class="stf-action-tile ${isPending ? 'is-on' : ''}" data-stf-studio="copy-welcome">
            ${iconHtml(isPending ? 'send' : 'message-square-share', 'hp-icon')}
            <span>${isPending ? 'نسخ رسالة الدعوة' : 'نسخ رسالة ترحيب'}</span>
          </button>

          ${
            isPending
              ? `
                <button type="button" class="stf-action-tile" data-stf-studio="share-whatsapp">
                  ${iconHtml('share-2', 'hp-icon')}
                  <span>إرسال عبر واتساب</span>
                </button>
              `
              : `
                <button type="button" class="stf-action-tile" data-stf-studio="copy-uid">
                  ${iconHtml('copy', 'hp-icon')}
                  <span>نسخ UID</span>
                </button>
              `
          }

          ${
            canForceReviewToggle
              ? `
                <button type="button" class="stf-action-tile ${
                  member.forceReview ? 'is-on' : ''
                }" data-stf-studio="toggle-force-review" ${isBusy ? 'disabled' : ''}>
                  ${iconHtml('clipboard-check', 'hp-icon')}
                  <span>${member.forceReview ? 'إلغاء المراجعة الإلزامية' : 'فرض المراجعة الإلزامية'}</span>
                </button>
              `
              : ''
          }

          ${
            canFreezeToggle
              ? `
                <button type="button" class="stf-action-tile ${
                  isFrozen ? 'is-success' : 'is-warn'
                }" data-stf-studio="toggle-status" ${isBusy ? 'disabled' : ''}>
                  ${iconHtml(isFrozen ? 'user-check' : 'user-x', 'hp-icon')}
                  <span>${isFrozen ? 'إعادة تنشيط الحساب' : 'تجميد وإيقاف الحساب'}</span>
                </button>
              `
              : ''
          }

          ${
            canDelete
              ? `
                <button type="button" class="stf-action-tile is-danger" data-stf-studio="delete" ${
                  isBusy ? 'disabled' : ''
                }>
                  ${iconHtml('trash-2', 'hp-icon')}
                  <span>${isPending ? 'إلغاء الدعوة' : 'حذف العضو نهائياً'}</span>
                </button>
              `
              : ''
          }
        </div>
      </section>
    `;

    renderIcons(host);
    syncDockForStudio(member);
  };

  const renderRolesAndPermsHost = (member) => {
    const host = container.querySelector('[data-stf-governance-host]');
    if (!host || !member || !editDraft) return;

    const isRoot = isRootMember(member);
    const canEdit = canEditTargetMember(member);
    const permsLocked = !canEdit || isRoot || editDraft.role === STAFF_ROLES.DEVELOPER;

    const groups = [
      { id: 'editorial', label: 'التحرير والنشر والمراجعة' },
      { id: 'coverage', label: 'القضايا والتغطيات واستوديو التصميم' },
      { id: 'admin', label: 'الإدارة والأمان والمراسلات السرية' },
    ];

    const activeCount = allPermDefs.filter((d) =>
      permsLocked && (isRoot || editDraft.role === STAFF_ROLES.DEVELOPER)
        ? true
        : Boolean(editDraft.permissions?.[d.key])
    ).length;

    host.innerHTML = `
      <section class="stf-panel">
        <div class="stf-panel-head">
          <h2 class="stf-panel-title">
            ${iconHtml('award', 'hp-icon hp-icon-sm')}
            <span>الدور الوظيفي في غرفة الأخبار</span>
          </h2>
          ${
            !permsLocked
              ? `
                <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-stf-studio="apply-role-defaults">
                  ${iconHtml('sparkles', 'hp-icon hp-icon-sm')}
                  <span>تطبيق صلاحيات الدور الافتراضية</span>
                </button>
              `
              : ''
          }
        </div>

        <div class="stf-roles-grid">
          ${STAFF_ROLE_OPTIONS.map((r) => {
            const selected = editDraft.role === r.id;
            const disabled = !canEdit || isRoot || !canAssignRole(r.id);
            return `
              <button
                type="button"
                class="stf-role-card ${selected ? 'is-selected' : ''}"
                data-stf-set-role="${escapeAttr(r.id)}"
                ${disabled ? 'disabled' : ''}
              >
                <span class="stf-role-head">
                  <span>${escapeHtml(r.label)}</span>
                  ${iconHtml(selected ? 'check-circle-2' : r.icon, 'hp-icon hp-icon-sm')}
                </span>
                <span class="stf-role-desc">${escapeHtml(r.description)}</span>
              </button>
            `;
          }).join('')}
        </div>
      </section>

      <section class="stf-panel">
        <div class="stf-panel-head">
          <h2 class="stf-panel-title">
            ${iconHtml('key-round', 'hp-icon hp-icon-sm')}
            <span>مصفوفة الصلاحيات الفردية (${activeCount} / ${allPermDefs.length})</span>
          </h2>
          ${
            !permsLocked
              ? `
                <div style="display:flex;gap:6px;">
                  <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-stf-perms-bulk="all">منح الكل</button>
                  <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-stf-perms-bulk="none">سحب الكل</button>
                </div>
              `
              : ''
          }
        </div>

        ${
          editDraft.role === STAFF_ROLES.DEVELOPER
            ? '<p class="stf-panel-sub">دور «مطور المنصة» يمنح جميع الصلاحيات تلقائياً وبشكل كامل.</p>'
            : '<p class="stf-panel-sub">خصّص صلاحيات هذا العضو بدقة، ثم اضغط «حفظ التعديلات» لاعتمادها سحابياً فوراً.</p>'
        }

        ${groups
          .map((grp) => {
            const defs = allPermDefs.filter((d) => d.group === grp.id);
            if (defs.length === 0) return '';
            return `
              <div class="stf-perm-group">
                <div class="stf-perm-group-title">${escapeHtml(grp.label)}</div>
                <div class="stf-perm-list">
                  ${defs
                    .map((def) => {
                      const isOn =
                        isRoot || editDraft.role === STAFF_ROLES.DEVELOPER
                          ? true
                          : Boolean(editDraft.permissions?.[def.key]);
                      return `
                        <div
                          class="stf-perm-row ${isOn ? 'is-on' : ''} ${permsLocked ? 'is-locked' : ''}"
                          ${permsLocked ? '' : `data-stf-toggle-perm="${escapeAttr(def.key)}" role="switch" aria-checked="${isOn ? 'true' : 'false'}" tabindex="0"`}
                        >
                          <div class="stf-perm-info">
                            <span class="stf-perm-icon">${iconHtml(def.icon, 'hp-icon hp-icon-sm')}</span>
                            <div style="min-width:0;">
                              <div class="stf-perm-title">${escapeHtml(def.label)}</div>
                              <div class="stf-perm-desc">${escapeHtml(def.description)}</div>
                            </div>
                          </div>
                          <span class="stf-switch ${isOn ? 'is-on' : ''}" aria-hidden="true">
                            <span class="stf-switch-knob"></span>
                          </span>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              </div>
            `;
          })
          .join('')}
      </section>
    `;

    renderIcons(host);
  };

  const renderProfileFormHost = (member) => {
    const host = container.querySelector('[data-stf-profile-host]');
    if (!host || !member || !editDraft) return;

    const canEdit = canEditTargetMember(member);
    const readonlyAttr = canEdit ? '' : 'disabled';

    host.innerHTML = `
      <section class="stf-panel">
        <div class="stf-panel-head">
          <h2 class="stf-panel-title">
            ${iconHtml('user-cog', 'hp-icon hp-icon-sm')}
            <span>البيانات التعريفية وزاوية «أقلام حجرية برس»</span>
          </h2>
        </div>

        <div class="stf-two-cols">
          <div class="stf-field">
            <label class="stf-label" for="stf-e-name">الاسم الكامل</label>
            <input id="stf-e-name" type="text" class="stf-input" maxlength="80" value="${escapeAttr(
              editDraft.displayName
            )}" ${readonlyAttr}>
          </div>
          <div class="stf-field">
            <label class="stf-label" for="stf-e-job">المسمى الوظيفي</label>
            <input id="stf-e-job" type="text" class="stf-input" maxlength="80" value="${escapeAttr(
              editDraft.jobTitle
            )}" placeholder="مثال: مراسل ميداني — الحجرية" ${readonlyAttr}>
          </div>
        </div>

        <div class="stf-field">
          <label class="stf-label" for="stf-e-wa">رقم الواتساب للتواصل الداخلي (اختياري)</label>
          <input id="stf-e-wa" type="tel" class="stf-input" maxlength="30" style="direction:ltr;text-align:right;" value="${escapeAttr(
            editDraft.whatsapp
          )}" placeholder="+9677..." ${readonlyAttr}>
        </div>

        <div class="stf-field">
          <label class="stf-label" for="stf-e-bio">نبذة مهنية موجزة</label>
          <textarea id="stf-e-bio" class="stf-textarea" rows="2" placeholder="نبذة تظهر في زاوية الأقلام فقط عند تفعيلها..." ${readonlyAttr}>${escapeHtml(
      editDraft.bio
    )}</textarea>
        </div>

        <div
          class="stf-perm-row ${editDraft.publicWriterEnabled ? 'is-on' : ''} ${
      canEdit ? '' : 'is-locked'
    }"
          ${
            canEdit
              ? `data-stf-toggle-public-writer role="switch" aria-checked="${
                  editDraft.publicWriterEnabled ? 'true' : 'false'
                }" tabindex="0"`
              : ''
          }
        >
          <div class="stf-perm-info">
            <span class="stf-perm-icon">${iconHtml('feather', 'hp-icon hp-icon-sm')}</span>
            <div style="min-width:0;">
              <div class="stf-perm-title">إظهار العضو في زاوية «أقلام حجرية برس»</div>
              <div class="stf-perm-desc">ينشر الاسم والصورة والنبذة فقط في الواجهة العامة دون البريد أو الواتساب.</div>
            </div>
          </div>
          <span class="stf-switch ${editDraft.publicWriterEnabled ? 'is-on' : ''}" aria-hidden="true">
            <span class="stf-switch-knob"></span>
          </span>
        </div>
      </section>
    `;

    renderIcons(host);
  };

  const renderSessionsHostOnly = () => {
    const host = container.querySelector('[data-stf-sessions-host]');
    const member = getSelectedMember();
    if (!host || !member) return;

    if (isPendingInviteMember(member) || (!actorIsAdmin && member.uid !== actorUid)) {
      host.innerHTML = '';
      return;
    }

    const canRevoke = actorIsAdmin && !isRootMember(member);

    host.innerHTML = `
      <section class="stf-panel">
        <div class="stf-panel-head">
          <h2 class="stf-panel-title">
            ${iconHtml('smartphone', 'hp-icon hp-icon-sm')}
            <span>الأجهزة والجلسات المتصلة (${memberSessions.length})</span>
          </h2>
          ${
            canRevoke && memberSessions.length > 0
              ? `
                <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" style="color:var(--hp-danger);" data-stf-studio="revoke-all-sessions">
                  ${iconHtml('log-out', 'hp-icon hp-icon-sm')}
                  <span>طرد جميع الأجهزة</span>
                </button>
              `
              : ''
          }
        </div>

        ${
          isLoadingSessions
            ? '<div class="stf-skeleton" style="height:76px;"></div>'
            : memberSessions.length === 0
            ? '<p class="stf-panel-sub">لا توجد جلسات أجهزة مسجّلة حالياً لهذا الحساب.</p>'
            : `
              <div class="stf-sessions-list">
                ${memberSessions
                  .map(
                    (s) => `
                      <div class="stf-session-row">
                        <div class="stf-session-info">
                          <span class="stf-session-icon">${iconHtml('smartphone', 'hp-icon hp-icon-sm')}</span>
                          <div style="min-width:0;">
                            <div class="stf-session-name">${escapeHtml(s.deviceName)}</div>
                            <div class="stf-session-meta">
                              ${
                                s.os || s.browser
                                  ? `${escapeHtml([s.os, s.browser].filter(Boolean).join(' • '))} • `
                                  : ''
                              }آخر نشاط: ${escapeHtml(formatRelativeTimeAr(s.lastSeenAt) || 'الآن')}
                            </div>
                          </div>
                        </div>
                        ${
                          canRevoke
                            ? `
                              <button
                                type="button"
                                class="hp-btn hp-btn-ghost hp-btn-sm"
                                style="color:var(--hp-danger);"
                                data-stf-revoke-session="${escapeAttr(s.id)}"
                              >
                                طرد
                              </button>
                            `
                            : ''
                        }
                      </div>
                    `
                  )
                  .join('')}
              </div>
            `
        }
      </section>
    `;

    renderIcons(host);
  };

  const renderMemberStudio = (member) => {
    currentMode = 'studio';

    if (!member) {
      if (isLoading) {
        container.innerHTML = `
          <div class="stf-studio">
            <div class="stf-skeleton"></div>
            <div class="stf-skeleton"></div>
          </div>
        `;
        return;
      }
      selectedUid = '';
      renderListShell();
      return;
    }

    if (mountedStudioUid === member.uid && container.querySelector('[data-stf-header-host]')) {
      renderStudioHeaderAndActions(member);
      if (!hasUnsavedDraft) {
        editDraft = buildEditDraftFromMember(member);
        renderRolesAndPermsHost(member);
      }
      return;
    }

    mountedStudioUid = member.uid;
    editDraft = buildEditDraftFromMember(member);
    hasUnsavedDraft = false;

    container.innerHTML = `
      <div class="stf-studio">
        <div style="display:flex;flex-direction:column;gap:14px;" data-stf-header-host></div>
        <div style="display:flex;flex-direction:column;gap:14px;" data-stf-governance-host></div>
        <div data-stf-profile-host></div>
        <div data-stf-sessions-host></div>
      </div>
    `;

    renderStudioHeaderAndActions(member);
    renderRolesAndPermsHost(member);
    renderProfileFormHost(member);
    attachSessionsListener(member);
  };

  // ===========================================================================
  // 6. الأوراق السفلية: دعوة عضو جديد (بدون UID) + شاشة الدعوة الجاهزة للواتساب
  // ===========================================================================

  const renderSheetUI = () => {
    const backdrop = container.querySelector('[data-stf-sheet-backdrop]');
    if (!backdrop) return;

    const isOpen = activeSheet === 'create' || (activeSheet === 'invite-ready' && Boolean(lastCreatedInvite));
    backdrop.hidden = !isOpen;
    if (!isOpen) {
      backdrop.innerHTML = '';
      return;
    }

    if (activeSheet === 'invite-ready' && lastCreatedInvite) {
      const invMember = lastCreatedInvite.member || {};
      const invMsg = lastCreatedInvite.inviteMessage || buildStaffWelcomeMessage(invMember);

      backdrop.innerHTML = `
        <div class="stf-sheet" role="dialog" aria-modal="true">
          <div class="stf-sheet-head">
            <span class="stf-sheet-title">
              ${iconHtml('check-circle-2', 'hp-icon hp-icon-sm')}
              <span>تم إصدار دعوة الانضمام بنجاح</span>
            </span>
            <button type="button" class="stf-icon-btn" data-stf-sheet-close aria-label="إغلاق">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="stf-sheet-body">
            <div class="stf-alert-banner is-root" style="margin:0;">
              ${iconHtml('shield-check', 'hp-icon hp-icon-sm')}
              <span>أرسل هذه الدعوة إلى «${escapeHtml(
                invMember.displayName || ''
              )}». بمجرد فتحه الرابط وتسجيل الدخول بحساب Google (${escapeHtml(
        invMember.email || ''
      )}) سيتفعّل حسابه وصلاحياته تلقائياً.</span>
            </div>

            <div class="stf-field">
              <label class="stf-label" for="stf-inv-preview">نص الدعوة الرسمية الجاهزة</label>
              <textarea
                id="stf-inv-preview"
                class="stf-textarea"
                rows="8"
                readonly
                style="font-size:0.84rem;line-height:1.65;"
              >${escapeHtml(invMsg)}</textarea>
            </div>
          </div>

          <div class="stf-sheet-foot" style="justify-content:space-between;flex-wrap:wrap;">
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-stf-invite-op="open-studio">
              ${iconHtml('key-round', 'hp-icon hp-icon-sm')}
              <span>تخصيص الصلاحيات</span>
            </button>

            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-stf-invite-op="whatsapp">
                ${iconHtml('share-2', 'hp-icon hp-icon-sm')}
                <span>واتساب</span>
              </button>
              <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-stf-invite-op="copy">
                ${iconHtml('copy', 'hp-icon hp-icon-sm')}
                <span>نسخ الدعوة</span>
              </button>
            </div>
          </div>
        </div>
      `;
      renderIcons(backdrop);
      return;
    }

    const assignableRoles = STAFF_ROLE_OPTIONS.filter((r) => canAssignRole(r.id));

    backdrop.innerHTML = `
      <div class="stf-sheet" role="dialog" aria-modal="true">
        <div class="stf-sheet-head">
          <span class="stf-sheet-title">
            ${iconHtml('user-plus', 'hp-icon hp-icon-sm')}
            <span>دعوة وإضافة عضو جديد للكادر</span>
          </span>
          <button type="button" class="stf-icon-btn" data-stf-sheet-close aria-label="إغلاق">
            ${iconHtml('x', 'hp-icon hp-icon-sm')}
          </button>
        </div>

        <div class="stf-sheet-body">
          <div class="stf-alert-banner is-root" style="margin:0;">
            ${iconHtml('sparkles', 'hp-icon hp-icon-sm')}
            <span>أدخل الاسم وبريد Google (Gmail) فقط دون الحاجة لـ UID أو كلمة مرور؛ سيجهّز الاستوديو دعوة رسمية للواتساب، وبمجرد دخول الزميل عبر Google يتفعّل حسابه وصلاحياته تلقائياً.</span>
          </div>

          <div class="stf-two-cols">
            <div class="stf-field">
              <label class="stf-label" for="stf-c-name">الاسم الكامل *</label>
              <input id="stf-c-name" type="text" class="stf-input" maxlength="80" value="${escapeAttr(
                createDraft.displayName
              )}" placeholder="الاسم كما يظهر في الاستوديو">
            </div>
            <div class="stf-field">
              <label class="stf-label" for="stf-c-email">بريد Google (Gmail) *</label>
              <input id="stf-c-email" type="email" class="stf-input" style="direction:ltr;text-align:left;" value="${escapeAttr(
                createDraft.email
              )}" placeholder="journalist@gmail.com">
            </div>
          </div>

          <div class="stf-two-cols">
            <div class="stf-field">
              <label class="stf-label" for="stf-c-role">الدور الوظيفي</label>
              <select id="stf-c-role" class="stf-select">
                ${assignableRoles
                  .map(
                    (r) =>
                      `<option value="${escapeAttr(r.id)}" ${
                        createDraft.role === r.id ? 'selected' : ''
                      }>${escapeHtml(r.label)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="stf-field">
              <label class="stf-label" for="stf-c-job">المسمى الوظيفي (اختياري)</label>
              <input id="stf-c-job" type="text" class="stf-input" maxlength="80" value="${escapeAttr(
                createDraft.jobTitle
              )}" placeholder="مراسل / محرر ميداني">
            </div>
          </div>

          <div class="stf-field">
            <label class="stf-label" for="stf-c-wa">رقم الواتساب لإرسال الدعوة (اختياري)</label>
            <input id="stf-c-wa" type="tel" class="stf-input" maxlength="30" style="direction:ltr;text-align:right;" value="${escapeAttr(
              createDraft.whatsapp
            )}" placeholder="+9677...">
          </div>

          <div
            class="stf-perm-row ${createDraft.forceReview ? 'is-on' : ''}"
            data-stf-create-toggle="forceReview"
            role="switch"
            aria-checked="${createDraft.forceReview ? 'true' : 'false'}"
            tabindex="0"
          >
            <div class="stf-perm-info">
              <span class="stf-perm-icon">${iconHtml('clipboard-check', 'hp-icon hp-icon-sm')}</span>
              <div>
                <div class="stf-perm-title">تفعيل المراجعة الإلزامية من البداية</div>
                <div class="stf-perm-desc">تُعرض جميع مواد العضو على غرفة المراجعة قبل النشر.</div>
              </div>
            </div>
            <span class="stf-switch ${createDraft.forceReview ? 'is-on' : ''}" aria-hidden="true">
              <span class="stf-switch-knob"></span>
            </span>
          </div>

          <div
            class="stf-perm-row ${createDraft.publicWriterEnabled ? 'is-on' : ''}"
            data-stf-create-toggle="publicWriterEnabled"
            role="switch"
            aria-checked="${createDraft.publicWriterEnabled ? 'true' : 'false'}"
            tabindex="0"
          >
            <div class="stf-perm-info">
              <span class="stf-perm-icon">${iconHtml('feather', 'hp-icon hp-icon-sm')}</span>
              <div>
                <div class="stf-perm-title">إظهار العضو في زاوية «أقلام حجرية برس»</div>
                <div class="stf-perm-desc">يُنشر ملفه التعريفي تلقائياً في الزاوية العامة فور تفعيل حسابه.</div>
              </div>
            </div>
            <span class="stf-switch ${createDraft.publicWriterEnabled ? 'is-on' : ''}" aria-hidden="true">
              <span class="stf-switch-knob"></span>
            </span>
          </div>
        </div>

        <div class="stf-sheet-foot">
          <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-stf-sheet-close>إلغاء</button>
          <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-stf-create-submit ${
            busyKey === 'create' ? 'disabled' : ''
          }>
            ${iconHtml('send', 'hp-icon hp-icon-sm')}
            <span>إصدار الدعوة وإضافة العضو</span>
          </button>
        </div>
      </div>
    `;
    renderIcons(backdrop);
  };

  // ===========================================================================
  // 7. إجراءات الحوكمة مع التأكيدات الصارمة
  // ===========================================================================

  const openStudio = (uid) => {
    const found = staffList.find((m) => m.uid === uid);
    if (!found) return;
    savedScrollY = window.scrollY || 0;
    selectedUid = found.uid;
    window.scrollTo(0, 0);
    renderMemberStudio(found);
  };

  const attemptCloseStudio = async () => {
    if (hasUnsavedDraft) {
      const ok = await confirmModal({
        title: 'تعديلات حوكمة غير محفوظة',
        icon: 'alert-triangle',
        tone: 'warning',
        message: 'لديك تعديلات على صلاحيات أو بيانات هذا العضو لم تُحفظ بعد. هل تريد المغادرة دون حفظ؟',
        confirmText: 'مغادرة دون حفظ',
        cancelText: 'البقاء والحفظ',
      });
      if (!ok || disposed) return;
    }

    selectedUid = '';
    mountedStudioUid = '';
    editDraft = null;
    hasUnsavedDraft = false;
    detachSessionsListener();
    clearAdaptiveDock(DOCK_ID);
    renderListShell();
    window.requestAnimationFrame(() => window.scrollTo(0, savedScrollY));
  };

  const runGuarded = async (key, btn, fn) => {
    if (busyKey) return;
    busyKey = key;
    if (btn instanceof HTMLButtonElement) setButtonBusy(btn, true);
    try {
      await fn();
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر تنفيذ الإجراء الإداري.', {
          type: 'error',
          duration: 5200,
        });
      }
    } finally {
      busyKey = '';
      if (!disposed && btn instanceof HTMLButtonElement) setButtonBusy(btn, false);
    }
  };

  const handleSaveGovernance = async (member, btn = null) => {
    if (!member || !editDraft) return;
    await runGuarded('save', btn, async () => {
      await updateStaffGovernance(member, {
        displayName: editDraft.displayName,
        jobTitle: editDraft.jobTitle,
        whatsapp: editDraft.whatsapp,
        bio: editDraft.bio,
        role: editDraft.role,
        permissions: editDraft.permissions,
        publicWriterEnabled: editDraft.publicWriterEnabled,
      });
      if (!disposed) {
        hasUnsavedDraft = false;
        showToast(`تم حفظ صلاحيات وبيانات «${editDraft.displayName || member.displayName}» سحابياً.`, {
          type: 'success',
        });
        const latest = getSelectedMember();
        if (latest) renderStudioHeaderAndActions(latest);
      }
    });
  };

  const handleToggleStatusFlow = async (member, btn = null) => {
    if (isPendingInviteMember(member)) {
      showToast('هذه دعوة معلّقة بانتظار دخول العضو عبر Google.', { type: 'info' });
      return;
    }

    const isCurrentlyFrozen = member.status === STAFF_STATUSES.FROZEN;

    if (isCurrentlyFrozen) {
      const ok = await confirmModal({
        title: 'إعادة تنشيط حساب عضو كادر',
        icon: 'user-check',
        tone: 'info',
        message: `سيتمكن «${member.displayName}» من الدخول إلى الاستوديو مجدداً بصلاحياته الحالية. هل تؤكد التنشيط؟`,
        confirmText: 'تنشيط الحساب',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;

      await runGuarded('status', btn, async () => {
        await setStaffAccountStatus(member, STAFF_STATUSES.ACTIVE);
        showToast(`تمت إعادة تنشيط حساب «${member.displayName}».`, { type: 'success' });
      });
      return;
    }

    // التجميد يتطلب إدخال سبب اختياري + تأكيد نهائي صارم
    const reason = await promptModal({
      title: `تجميد وإيقاف حساب «${member.displayName}»`,
      icon: 'user-x',
      label: 'سبب التجميد (اختياري — يُحفظ في سجل التدقيق)',
      placeholder: 'مثال: إجازة مؤقتة أو مخالفة تحريرية...',
      required: false,
      confirmText: 'متابعة للتأكيد',
      cancelText: 'إلغاء',
    });
    if (reason === null || disposed) return;

    const confirmed = await confirmModal({
      title: 'تأكيد إيقاف وتجميد الحساب',
      icon: 'ban',
      tone: 'danger',
      message: `سيُمنع «${member.displayName}» فوراً من الدخول أو النشر في الاستوديو حتى تعيد تنشيطه. هل تؤكد التجميد؟`,
      confirmText: 'تأكيد التجميد الآن',
      cancelText: 'تراجع',
    });
    if (!confirmed || disposed) return;

    await runGuarded('status', btn, async () => {
      await setStaffAccountStatus(member, STAFF_STATUSES.FROZEN, { reason });
      showToast(`تم تجميد حساب «${member.displayName}» وتسجيل الإجراء في التدقيق.`, {
        type: 'warning',
      });
    });
  };

  const handleDeleteMemberFlow = async (member, btn = null) => {
    const isPending = isPendingInviteMember(member);

    if (isPending) {
      const ok = await confirmModal({
        title: 'إلغاء دعوة الانضمام المعلّقة',
        icon: 'trash-2',
        tone: 'danger',
        message: `هل تؤكد إلغاء دعوة «${member.displayName}» (${member.email})؟ لن يتمكن من تفعيل حسابه عبر الرابط السابق.`,
        confirmText: 'إلغاء الدعوة',
        cancelText: 'تراجع',
      });
      if (!ok || disposed) return;

      await runGuarded('delete', btn, async () => {
        await deleteStaffMember(member);
        showToast(`تم إلغاء دعوة «${member.displayName}» بنجاح.`, { type: 'info' });
        hasUnsavedDraft = false;
        selectedUid = '';
        mountedStudioUid = '';
        detachSessionsListener();
        clearAdaptiveDock(DOCK_ID);
        renderListShell();
      });
      return;
    }

    const step1 = await confirmModal({
      title: 'حذف ملف عضو كادر نهائياً',
      icon: 'trash-2',
      tone: 'danger',
      message: `أنت على وشك حذف ملف «${member.displayName}» (${member.email}) نهائياً من دليل الكادر وزاوية الأقلام (تبقى مقالاته المنشورة محفوظة). هل تريد المتابعة؟`,
      confirmText: 'متابعة الحذف',
      cancelText: 'إلغاء',
    });
    if (!step1 || disposed) return;

    const verify = await promptModal({
      title: 'التأكيد النهائي قبل الحذف',
      icon: 'alert-octagon',
      label: 'اكتب كلمة «حذف» للتأكيد القاطع على إزالة الحساب من الكادر',
      placeholder: 'حذف',
      required: true,
      confirmText: 'حذف نهائي',
      cancelText: 'إلغاء',
    });
    if (disposed || !verify) return;

    if (verify.trim() !== 'حذف') {
      showToast('تم إلغاء الحذف؛ لم تتطابق كلمة التأكيد.', { type: 'info' });
      return;
    }

    await runGuarded('delete', btn, async () => {
      await deleteStaffMember(member);
      showToast(`تم حذف ملف «${member.displayName}» من الكادر نهائياً.`, { type: 'info' });
      hasUnsavedDraft = false;
      selectedUid = '';
      mountedStudioUid = '';
      detachSessionsListener();
      clearAdaptiveDock(DOCK_ID);
      renderListShell();
    });
  };

  // ===========================================================================
  // 8. الرسم المبدئي والاشتراك اللحظي في الكادر وسجل التدقيق
  // ===========================================================================

  if (selectedUid) renderMemberStudio(null);
  else renderListShell();

  const unsubStaff = subscribeStaffList({
    onData: (list) => {
      if (disposed) return;
      isLoading = false;
      loadError = '';
      staffList = list;
      searchIndex.updateItems(
        list.map((m) => ({
          ...m,
          roleLabel: getRoleDisplayMeta(m.role).label,
        }))
      );

      if (selectedUid) {
        const cur = getSelectedMember();
        if (cur) renderMemberStudio(cur);
        else {
          selectedUid = '';
          renderListShell();
        }
      } else {
        renderListBodyOnly();
      }
    },
    onError: (err) => {
      if (disposed) return;
      isLoading = false;
      loadError = err?.message || 'تعذّر جلب قائمة الكادر من Firestore.';
      if (selectedUid) {
        selectedUid = '';
        renderListShell();
      } else {
        renderListBodyOnly();
      }
    },
  });

  const unsubAudit = subscribeStaffAuditLogs({
    onData: (logs) => {
      if (disposed) return;
      auditLogs = logs;
      if (currentMode === 'list') {
        renderListBodyOnly();
      }
    },
  });

  // ===========================================================================
  // 9. معالجة الأحداث (الإدخال، التغييرات، والنقر)
  // ===========================================================================

  const onInput = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.id === 'stf-search' && t instanceof HTMLInputElement) {
      searchQuery = t.value;
      renderListBodyOnly();
      return;
    }

    if (activeSheet === 'create') {
      if (t.id === 'stf-c-name' && t instanceof HTMLInputElement) createDraft.displayName = t.value;
      else if (t.id === 'stf-c-email' && t instanceof HTMLInputElement) createDraft.email = t.value;
      else if (t.id === 'stf-c-job' && t instanceof HTMLInputElement) createDraft.jobTitle = t.value;
      else if (t.id === 'stf-c-wa' && t instanceof HTMLInputElement) createDraft.whatsapp = t.value;
      return;
    }

    if (editDraft && currentMode === 'studio') {
      let changed = false;
      if (t.id === 'stf-e-name' && t instanceof HTMLInputElement) {
        editDraft.displayName = t.value;
        changed = true;
      } else if (t.id === 'stf-e-job' && t instanceof HTMLInputElement) {
        editDraft.jobTitle = t.value;
        changed = true;
      } else if (t.id === 'stf-e-wa' && t instanceof HTMLInputElement) {
        editDraft.whatsapp = t.value;
        changed = true;
      } else if (t.id === 'stf-e-bio' && t instanceof HTMLTextAreaElement) {
        editDraft.bio = t.value;
        changed = true;
      }
      if (changed && !hasUnsavedDraft) {
        hasUnsavedDraft = true;
        const member = getSelectedMember();
        if (member) renderStudioHeaderAndActions(member);
      }
    }
  };

  const onChange = (event) => {
    const t = event.target;
    if (t instanceof HTMLSelectElement && t.id === 'stf-c-role') {
      createDraft.role = t.value;
    }
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    // 1) إغلاق الورقة السفلية
    if (el.hasAttribute('data-stf-sheet-backdrop') || el.closest('[data-stf-sheet-close]')) {
      activeSheet = '';
      renderSheetUI();
      return;
    }

    // 2) أزرار شاشة نجاح الدعوة الجاهزة
    const invOpBtn = el.closest('[data-stf-invite-op]');
    if (invOpBtn instanceof HTMLButtonElement && lastCreatedInvite) {
      const op = invOpBtn.getAttribute('data-stf-invite-op');
      const msg =
        lastCreatedInvite.inviteMessage || buildStaffWelcomeMessage(lastCreatedInvite.member || {});
      if (op === 'copy') {
        await copyToClipboard(msg, 'تم نسخ رسالة الدعوة الرسمية لإرسالها عبر واتساب.');
      } else if (op === 'whatsapp') {
        const waUrl = buildWhatsAppShareUrl(msg, lastCreatedInvite.member?.whatsapp || '');
        window.open(waUrl, '_blank', 'noopener,noreferrer');
      } else if (op === 'open-studio') {
        const targetUid = lastCreatedInvite.uid || '';
        activeSheet = '';
        renderSheetUI();
        if (targetUid) openStudio(targetUid);
      }
      return;
    }

    // 3) زر نسخ الدعوة السريع على بطاقة العضو المدعو
    const quickCopyBtn = el.closest('[data-stf-copy-card-invite]');
    if (quickCopyBtn instanceof HTMLButtonElement) {
      event.stopPropagation();
      const uid = quickCopyBtn.getAttribute('data-stf-copy-card-invite') || '';
      const found = staffList.find((m) => m.uid === uid);
      if (found) {
        await copyToClipboard(
          buildStaffWelcomeMessage(found),
          'تم نسخ رسالة الدعوة الرسمية لإرسالها عبر واتساب.'
        );
      }
      return;
    }

    // 4) فتح استوديو حوكمة عضو
    const openCard = el.closest('[data-stf-open]');
    if (openCard instanceof HTMLElement) {
      openStudio(openCard.getAttribute('data-stf-open') || '');
      return;
    }

    // 5) تبويبات ومؤشرات القائمة
    const tabBtn = el.closest('[data-stf-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const next = tabBtn.getAttribute('data-stf-tab') || 'all';
      if (next !== activeTab) {
        activeTab = next;
        renderListBodyOnly();
      }
      return;
    }

    const listAct = el.closest('[data-stf-action]');
    if (listAct instanceof HTMLButtonElement) {
      const act = listAct.getAttribute('data-stf-action');
      if (act === 'open-create') {
        createDraft = createEmptyNewMemberDraft();
        activeSheet = 'create';
        renderSheetUI();
      } else if (act === 'clear-search') {
        searchQuery = '';
        const inp = container.querySelector('#stf-search');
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

    // 6) نموذج دعوة عضو جديد
    const createToggle = el.closest('[data-stf-create-toggle]');
    if (createToggle instanceof HTMLElement) {
      const key = createToggle.getAttribute('data-stf-create-toggle');
      if (key === 'forceReview' || key === 'publicWriterEnabled') {
        createDraft[key] = !createDraft[key];
        renderSheetUI();
      }
      return;
    }

    const createSubmitBtn = el.closest('[data-stf-create-submit]');
    if (createSubmitBtn instanceof HTMLButtonElement) {
      await runGuarded('create', createSubmitBtn, async () => {
        const res = await createStaffMember(createDraft);
        if (!disposed) {
          lastCreatedInvite = {
            uid: res.uid,
            member: res.member || { ...createDraft, uid: res.uid, status: STAFF_STATUSES.PENDING },
            inviteMessage: res.inviteMessage || '',
          };
          activeSheet = 'invite-ready';
          renderSheetUI();
          showToast(`تم إصدار دعوة الانضمام لـ «${createDraft.displayName}» بنجاح.`, {
            type: 'success',
            duration: 4000,
          });
        }
      });
      return;
    }

    // 7) تبديل الدور والصلاحيات الفردية داخل استوديو العضو
    const roleBtn = el.closest('[data-stf-set-role]');
    if (roleBtn instanceof HTMLButtonElement && editDraft) {
      const nextRole = roleBtn.getAttribute('data-stf-set-role') || STAFF_ROLES.CORRESPONDENT;
      const member = getSelectedMember();
      if (!member || !canAssignRole(nextRole)) return;
      editDraft.role = nextRole;
      editDraft.permissions = buildDefaultPermissionsForRole(nextRole);
      hasUnsavedDraft = true;
      renderStudioHeaderAndActions(member);
      renderRolesAndPermsHost(member);
      showToast(`تم اختيار دور «${getRoleDisplayMeta(nextRole).label}» — اضغط حفظ للاعتماد.`, {
        type: 'info',
        duration: 2600,
      });
      return;
    }

    const permRow = el.closest('[data-stf-toggle-perm]');
    if (permRow instanceof HTMLElement && editDraft) {
      const key = permRow.getAttribute('data-stf-toggle-perm') || '';
      const member = getSelectedMember();
      if (!key || !member) return;
      editDraft.permissions[key] = !editDraft.permissions[key];
      hasUnsavedDraft = true;
      renderStudioHeaderAndActions(member);
      renderRolesAndPermsHost(member);
      return;
    }

    const bulkBtn = el.closest('[data-stf-perms-bulk]');
    if (bulkBtn instanceof HTMLButtonElement && editDraft) {
      const mode = bulkBtn.getAttribute('data-stf-perms-bulk');
      const member = getSelectedMember();
      if (!member) return;
      const val = mode === 'all';
      for (const def of allPermDefs) editDraft.permissions[def.key] = val;
      hasUnsavedDraft = true;
      renderStudioHeaderAndActions(member);
      renderRolesAndPermsHost(member);
      return;
    }

    if (el.closest('[data-stf-toggle-public-writer]') && editDraft) {
      const member = getSelectedMember();
      if (!member) return;
      editDraft.publicWriterEnabled = !editDraft.publicWriterEnabled;
      hasUnsavedDraft = true;
      renderStudioHeaderAndActions(member);
      renderProfileFormHost(member);
      return;
    }

    // 8) طرد جلسة جهاز واحد
    const revokeBtn = el.closest('[data-stf-revoke-session]');
    if (revokeBtn instanceof HTMLButtonElement) {
      const sId = revokeBtn.getAttribute('data-stf-revoke-session') || '';
      const member = getSelectedMember();
      if (!sId || !member) return;
      const ok = await confirmModal({
        title: 'طرد جهاز متصل عن بُعد',
        icon: 'log-out',
        tone: 'warning',
        message: `سيتم إنهاء جلسة هذا الجهاز لحساب «${member.displayName}» فوراً. هل تؤكد؟`,
        confirmText: 'طرد الجهاز',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;
      await runGuarded('revoke', revokeBtn, async () => {
        await revokeStaffSession(member, sId);
        showToast('تم إنهاء الجلسة وطرد الجهاز عن بُعد.', { type: 'success' });
      });
      return;
    }

    // 9) إجراءات شريط وأدوات استوديو العضو
    const studioBtn = el.closest('[data-stf-studio]');
    if (studioBtn instanceof HTMLButtonElement) {
      const op = studioBtn.getAttribute('data-stf-studio');
      const member = getSelectedMember();

      if (op === 'back') {
        await attemptCloseStudio();
        return;
      }
      if (!member) return;

      if (op === 'save') {
        await handleSaveGovernance(member, studioBtn);
      } else if (op === 'copy-welcome') {
        await copyToClipboard(
          buildStaffWelcomeMessage(member),
          isPendingInviteMember(member)
            ? 'تم نسخ رسالة الدعوة الرسمية لإرسالها عبر واتساب.'
            : 'تم نسخ رسالة الترحيب لإرسالها للعضو.'
        );
      } else if (op === 'share-whatsapp') {
        const waUrl = buildWhatsAppShareUrl(
          buildStaffWelcomeMessage(member),
          member.whatsapp || ''
        );
        window.open(waUrl, '_blank', 'noopener,noreferrer');
      } else if (op === 'copy-uid') {
        await copyToClipboard(member.uid, 'تم نسخ معرّف العضو (UID).');
      } else if (op === 'apply-role-defaults' && editDraft) {
        editDraft.permissions = buildDefaultPermissionsForRole(editDraft.role);
        hasUnsavedDraft = true;
        renderStudioHeaderAndActions(member);
        renderRolesAndPermsHost(member);
        showToast('تم ضبط الصلاحيات الافتراضية للدور المختار.', { type: 'info' });
      } else if (op === 'toggle-force-review') {
        const nextFlag = !member.forceReview;
        const ok = await confirmModal({
          title: nextFlag ? 'فرض المراجعة الإلزامية' : 'إلغاء المراجعة الإلزامية',
          icon: 'clipboard-check',
          tone: nextFlag ? 'warning' : 'info',
          message: nextFlag
            ? `سيُلزم «${member.displayName}» بإرسال جميع أخباره لغرفة المراجعة قبل النشر حتى لو امتلك صلاحية النشر المباشر. هل تؤكد؟`
            : `سيُلغى قيد المراجعة الإلزامية عن «${member.displayName}». هل تؤكد؟`,
          confirmText: 'تأكيد',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        await runGuarded('force-review', studioBtn, async () => {
          await setStaffForceReview(member, nextFlag);
          showToast(
            nextFlag ? 'تم تفعيل المراجعة الإلزامية للعضو.' : 'تم إلغاء المراجعة الإلزامية.',
            { type: 'success' }
          );
        });
      } else if (op === 'toggle-status') {
        await handleToggleStatusFlow(member, studioBtn);
      } else if (op === 'revoke-all-sessions') {
        const ok = await confirmModal({
          title: 'طرد جميع الأجهزة المتصلة',
          icon: 'log-out',
          tone: 'danger',
          message: `سيتم إنهاء جميع الجلسات النشطة (${memberSessions.length}) لحساب «${member.displayName}» عن بُعد. هل تؤكد؟`,
          confirmText: 'طرد جميع الأجهزة',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        await runGuarded('revoke-all', studioBtn, async () => {
          const res = await revokeAllStaffSessions(member, memberSessions);
          showToast(`تم إنهاء ${res.count} جلسة نشطة عن بُعد.`, { type: 'success' });
        });
      } else if (op === 'delete') {
        await handleDeleteMemberFlow(member, studioBtn);
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    detachSessionsListener();
    if (typeof unsubStaff === 'function') unsubStaff();
    if (typeof unsubAudit === 'function') unsubAudit();
    clearAdaptiveDock(DOCK_ID);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderStaffView;

// === END OF js/views/staff/staff.js ===
