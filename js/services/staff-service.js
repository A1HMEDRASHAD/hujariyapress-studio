// =============================================================================
// خدمة إدارة الكادر والصلاحيات والحوكمة الأمنية — استوديو حجرية برس (Hujariya Press)
// متوافقة بالكامل مع قواعد Firestore: staff + الدعوات التلقائية + sessions + public_writers + studio_audit
// إضافة عضو بالبريد الإلكتروني فقط (بدون الحاجة لـ Firebase UID) + تفعيل تلقائي عبر Google
// حصانة المؤسس الجذري + التجميد والتنشيط + المراجعة الإلزامية + طرد الجلسات عن بُعد
// مصفوفة الصلاحيات الفردية (بما فيها استوديو التصميم والمراسلات السرية) + سجل تدقيق حي
// =============================================================================

import * as constants from '../config/constants.js';
import * as fb from '../config/firebase-config.js';
import * as appState from '../core/state.js';
import { normalizeToDate } from '../core/ui.js';

const STAFF_COLLECTION = constants.COLLECTIONS?.STAFF || 'staff';
const PUBLIC_WRITERS_COLLECTION = constants.COLLECTIONS?.PUBLIC_WRITERS || 'public_writers';
const AUDIT_COLLECTION = constants.COLLECTIONS?.STUDIO_AUDIT || 'studio_audit';
const ROOT_EMAIL = String(
  constants.ROOT_EMAIL || constants.ORG_INFO?.rootEmail || 'rawialshamal@gmail.com'
).toLowerCase();

// =============================================================================
// 1. تعريف الأدوار القياسية ومصفوفة الصلاحيات الفردية الموحّدة
// =============================================================================

export const STAFF_ROLES = Object.freeze({
  DEVELOPER: 'developer',
  MANAGING_EDITOR: 'managing_editor',
  EDITOR: 'editor',
  CORRESPONDENT: 'correspondent',
});

export const STAFF_ROLE_OPTIONS = Object.freeze([
  {
    id: 'developer',
    label: constants.ROLE_META?.developer?.label || 'مطور المنصة',
    description: 'صلاحيات تقنية وإدارية شاملة على كامل المنظومة وإعدادات الموقع العام.',
    icon: constants.ROLE_META?.developer?.icon || 'shield-check',
    badgeClass: constants.ROLE_META?.developer?.badgeClass || 'hp-badge-crimson',
    rank: 0,
  },
  {
    id: 'managing_editor',
    label: constants.ROLE_META?.managing_editor?.label || 'مدير التحرير',
    description: 'إدارة غرفة الأخبار والمراجعة والكادر والصلاحيات والقضايا والتغطيات.',
    icon: constants.ROLE_META?.managing_editor?.icon || 'crown',
    badgeClass: constants.ROLE_META?.managing_editor?.badgeClass || 'hp-badge-crimson',
    rank: 1,
  },
  {
    id: 'editor',
    label: constants.ROLE_META?.editor?.label || 'محرر ومدقق',
    description: 'تحرير ومراجعة المواد، إدارة القضايا والتغطيات وفق الصلاحيات الممنوحة.',
    icon: constants.ROLE_META?.editor?.icon || 'pen-tool',
    badgeClass: constants.ROLE_META?.editor?.badgeClass || 'hp-badge-info',
    rank: 2,
  },
  {
    id: 'correspondent',
    label: constants.ROLE_META?.correspondent?.label || 'مراسل / صحفي',
    description: 'كتابة الأخبار وإرسالها لغرفة المراجعة مع العزل الصامت الافتراضي.',
    icon: constants.ROLE_META?.correspondent?.icon || 'user',
    badgeClass: constants.ROLE_META?.correspondent?.badgeClass || 'hp-badge-neutral',
    rank: 3,
  },
]);

export const STAFF_STATUSES = Object.freeze({
  ACTIVE: 'active',
  PENDING: 'pending',
  FROZEN: 'frozen',
});

/**
 * توليد معرّف وثيقة الدعوة القياسي المطابق لقواعد Firestore (`inv_<email>`).
 */
export function buildStaffInviteId(email = '') {
  const clean = String(email || '').trim().toLowerCase();
  return clean ? `inv_${clean}` : '';
}

/**
 * التحقق مما إذا كان السجل دعوة بانتظار التفعيل عبر Google.
 */
export function isPendingInviteMember(member) {
  if (!member || typeof member !== 'object') return false;
  return (
    member.status === STAFF_STATUSES.PENDING ||
    Boolean(member.isInvite) ||
    String(member.uid || '').startsWith('inv_')
  );
}

/**
 * كتالوج الصلاحيات الفردية الكامل (مقسّم لفئات واضحة ليظهر بسلاسة في لوحة الحوكمة).
 */
export const PERMISSION_CATALOG = Object.freeze([
  // فئة التحرير والنشر
  {
    key: 'canPublishDirect',
    group: 'editorial',
    groupLabel: 'التحرير والنشر والمراجعة',
    label: 'النشر المباشر',
    description: 'نشر الأخبار والجدولة مباشرة دون انتظار اعتماد غرفة المراجعة.',
    icon: 'send',
  },
  {
    key: 'canReview',
    group: 'editorial',
    groupLabel: 'التحرير والنشر والمراجعة',
    label: 'غرفة المراجعة والاعتماد',
    description: 'مراجعة مواد الكادر واعتماد نشرها أو إعادتها بملاحظة تحريرية.',
    icon: 'clipboard-check',
  },
  {
    key: 'canViewAllPosts',
    group: 'editorial',
    groupLabel: 'التحرير والنشر والمراجعة',
    label: 'كسر العزل الصامت',
    description: 'الاطلاع على جميع منشورات ومسودات الكادر بدلاً من مواده الخاصة فقط.',
    icon: 'eye',
  },
  {
    key: 'canEditOthersPosts',
    group: 'editorial',
    groupLabel: 'التحرير والنشر والمراجعة',
    label: 'تعديل مواد الآخرين',
    description: 'إجراء تعديلات تحريرية على مقالات بقية الصحفيين والمراسلين.',
    icon: 'file-edit',
  },
  {
    key: 'canDeleteContent',
    group: 'editorial',
    groupLabel: 'التحرير والنشر والمراجعة',
    label: 'حذف المحتوى',
    description: 'حذف المنشورات والملفات والتغطيات نهائياً بعد التأكيد المزدوج.',
    icon: 'trash-2',
  },
  {
    key: 'canManageBreaking',
    group: 'editorial',
    groupLabel: 'التحرير والنشر والمراجعة',
    label: 'الأخبار العاجلة والطوارئ',
    description: 'تفعيل شريط الأخبار العاجلة، التعميمات الإدارية، ووضع الطوارئ.',
    icon: 'zap',
  },

  // فئة القضايا والتغطيات والتصميم
  {
    key: 'canManageDossiers',
    group: 'coverage',
    groupLabel: 'القضايا والتغطيات والتصميم',
    label: 'ملفات القضايا الحية',
    description: 'إنشاء وإدارة ملفات القضايا وربط المقالات وتحديث الحقائق الرئيسية.',
    icon: 'folder-kanban',
  },
  {
    key: 'canManageLive',
    group: 'coverage',
    groupLabel: 'القضايا والتغطيات والتصميم',
    label: 'إدارة التغطيات الحية',
    description: 'فتح غرف البث التحريري المباشر والتحكم في إيقافها وإنهائها.',
    icon: 'radio',
  },
  {
    key: 'canUseDesigner',
    group: 'coverage',
    groupLabel: 'القضايا والتغطيات والتصميم',
    label: 'استوديو مونتاج الصور',
    description: 'فتح استوديو التصميم المستقل وتخصيص الطبقات والشعارات والصور.',
    icon: 'image',
  },
  {
    key: 'canManageTemplates',
    group: 'coverage',
    groupLabel: 'القضايا والتغطيات والتصميم',
    label: 'اعتماد قوالب الفريق',
    description: 'حفظ وتعديل وحذف قوالب التصميم السحابية المعتمدة لكامل الفريق.',
    icon: 'layout-template',
  },

  // فئة الإدارة والأقسام والأمان
  {
    key: 'canManageSections',
    group: 'admin',
    groupLabel: 'الإدارة والأمان والاتصال',
    label: 'إدارة الأقسام',
    description: 'إضافة وترتيب وتعديل أقسام الموقع الإخباري.',
    icon: 'layers',
  },
  {
    key: 'canManageAds',
    group: 'admin',
    groupLabel: 'الإدارة والأمان والاتصال',
    label: 'المحتوى الإعلاني والرعاية',
    description: 'وسم المواد الإعلانية وإدارة مساحات الرعاية في الموقع.',
    icon: 'megaphone',
  },
  {
    key: 'canViewAnalytics',
    group: 'admin',
    groupLabel: 'الإدارة والأمان والاتصال',
    label: 'الإحصائيات والتقارير',
    description: 'الاطلاع على إحصائيات القراءة والأداء اليومي للمنصة.',
    icon: 'bar-chart-3',
  },
  {
    key: 'canDelegatePermissions',
    group: 'admin',
    groupLabel: 'الإدارة والأمان والاتصال',
    label: 'إدارة الكادر والصلاحيات',
    description: 'إضافة أعضاء وتعديل صلاحياتهم وتجميد حساباتهم دون المساس بالمطور.',
    icon: 'users',
  },
  {
    key: 'canUseSecretChat',
    group: 'admin',
    groupLabel: 'الإدارة والأمان والاتصال',
    label: 'المراسلات السرية',
    description: 'الوصول إلى قناة المراسلات السرية المعزولة.',
    icon: 'lock',
  },
]);

export function getAllPermissionDefinitions() {
  const known = new Map();
  for (const item of PERMISSION_CATALOG) {
    known.set(item.key, item);
  }

  // دمج أي صلاحية إضافية معرّفة في constants.js تلقائياً دون فقدانها
  const extraKeys = Array.isArray(constants.PERMISSION_KEYS) ? constants.PERMISSION_KEYS : [];
  for (const key of extraKeys) {
    if (!key || known.has(key)) continue;
    const meta = constants.PERMISSION_META?.[key] || {};
    known.set(key, {
      key,
      group: 'admin',
      groupLabel: 'الإدارة والأمان والاتصال',
      label: meta.label || key,
      description: meta.description || 'صلاحية مخصّصة للعضو داخل الاستوديو.',
      icon: meta.icon || 'key-round',
    });
  }

  return Array.from(known.values());
}

/**
 * قوالب الصلاحيات الافتراضية عند اختيار دور جديد (يمكن تخصيص كل مفتاح فردياً بعدها).
 */
export function buildDefaultPermissionsForRole(roleId) {
  const allDefs = getAllPermissionDefinitions();
  const map = {};
  for (const def of allDefs) map[def.key] = false;

  if (roleId === STAFF_ROLES.DEVELOPER) {
    for (const def of allDefs) map[def.key] = true;
    return map;
  }

  if (roleId === STAFF_ROLES.MANAGING_EDITOR) {
    for (const def of allDefs) map[def.key] = true;
    return map;
  }

  if (roleId === STAFF_ROLES.EDITOR) {
    map.canPublishDirect = true;
    map.canReview = true;
    map.canViewAllPosts = true;
    map.canEditOthersPosts = true;
    map.canManageDossiers = true;
    map.canManageLive = true;
    map.canUseDesigner = true;
    return map;
  }

  // المراسل / الصحفي الافتراضي: عزل صامت ومراجعة قبل النشر
  return map;
}

// =============================================================================
// 2. مصفوفة التحقق الأمني من الصلاحيات وحصانة المؤسس الجذري
// =============================================================================

function getActorInfo(state = appState.getState()) {
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  return {
    uid: user.uid || staff.uid || '',
    email: String(user.email || staff.email || '').toLowerCase(),
    name: staff.displayName || user.displayName || constants.ORG_INFO?.defaultAuthorName || 'الإدارة',
  };
}

export function isRootMember(member) {
  if (!member || typeof member !== 'object') return false;
  return (
    Boolean(member.isRoot) ||
    String(member.email || '').trim().toLowerCase() === ROOT_EMAIL
  );
}

export function canAccessStaffGovernance(state = appState.getState()) {
  if (!appState.isActiveStaff(state)) return false;
  return (
    appState.isAdmin(state) ||
    appState.isDeveloper(state) ||
    appState.hasPermission('canDelegatePermissions', state)
  );
}

export function canEditTargetMember(targetMember, state = appState.getState()) {
  if (!canAccessStaffGovernance(state) || !targetMember) return false;
  const actorIsRoot = appState.isRootUser(state);
  const actorIsDev = appState.isDeveloper(state);

  if (isRootMember(targetMember)) {
    return actorIsRoot;
  }
  if (targetMember.role === STAFF_ROLES.DEVELOPER && !actorIsDev) {
    return false;
  }
  return true;
}

export function canDeleteTargetMember(targetMember, state = appState.getState()) {
  if (!canEditTargetMember(targetMember, state)) return false;
  const actor = getActorInfo(state);
  if (targetMember.uid === actor.uid) return false;
  if (isRootMember(targetMember)) return false;
  if (isPendingInviteMember(targetMember)) {
    return canAccessStaffGovernance(state);
  }
  return appState.isAdmin(state) || appState.isDeveloper(state);
}

export function canAssignRole(roleId, state = appState.getState()) {
  if (roleId === STAFF_ROLES.DEVELOPER) {
    return appState.isDeveloper(state);
  }
  return canAccessStaffGovernance(state);
}

// =============================================================================
// 3. تطبيع بيانات الكادر والدعوات والجلسات وسجل التدقيق
// =============================================================================

export function getRoleDisplayMeta(roleId) {
  return (
    STAFF_ROLE_OPTIONS.find((r) => r.id === roleId) ||
    STAFF_ROLE_OPTIONS[STAFF_ROLE_OPTIONS.length - 1]
  );
}

export function normalizeStaffRecord(uid, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const docId = String(uid || data.uid || '');
  const email = String(data.email || '').trim().toLowerCase();
  const rootFlag = Boolean(data.isRoot) || email === ROOT_EMAIL;
  const role = rootFlag
    ? STAFF_ROLES.DEVELOPER
    : STAFF_ROLE_OPTIONS.some((r) => r.id === data.role)
    ? data.role
    : STAFF_ROLES.CORRESPONDENT;

  const isInvite =
    !rootFlag &&
    (data.status === STAFF_STATUSES.PENDING ||
      Boolean(data.isInvite) ||
      docId.startsWith('inv_'));

  const status = rootFlag
    ? STAFF_STATUSES.ACTIVE
    : isInvite
    ? STAFF_STATUSES.PENDING
    : data.status === STAFF_STATUSES.ACTIVE
    ? STAFF_STATUSES.ACTIVE
    : STAFF_STATUSES.FROZEN;

  const rawPerms =
    data.permissions && typeof data.permissions === 'object' ? data.permissions : {};
  const permissions = {};
  for (const def of getAllPermissionDefinitions()) {
    permissions[def.key] =
      rootFlag || role === STAFF_ROLES.DEVELOPER ? true : Boolean(rawPerms[def.key]);
  }

  const createdAt = normalizeToDate(data.createdAt);
  const updatedAt = normalizeToDate(data.updatedAt) || createdAt;
  const lastLoginAt = normalizeToDate(data.lastLoginAt);

  return {
    uid: docId,
    email,
    displayName: String(data.displayName || '').trim() || email.split('@')[0] || 'عضو كادر',
    jobTitle: String(data.jobTitle || '').trim(),
    bio: String(data.bio || '').trim(),
    photoUrl: String(data.photoUrl || '').trim(),
    whatsapp: String(data.whatsapp || '').trim(),
    role,
    status,
    isInvite,
    isRoot: rootFlag,
    forceReview: rootFlag || role === STAFF_ROLES.DEVELOPER ? false : Boolean(data.forceReview),
    publicWriterEnabled: Boolean(data.publicWriterEnabled),
    freezeReason: String(data.freezeReason || '').trim(),
    permissions,
    activePermsCount: Object.values(permissions).filter(Boolean).length,
    passkeyEnabled: Boolean(data.passkeyEnabled),
    hasPin: Boolean(data.pinHash),
    createdByName: String(data.createdByName || ''),
    updatedByName: String(data.updatedByName || ''),
    createdAt,
    updatedAt,
    lastLoginAt,
    lastLoginMs: lastLoginAt ? lastLoginAt.getTime() : 0,
  };
}

function getStatusSortRank(status) {
  if (status === STAFF_STATUSES.ACTIVE) return 0;
  if (status === STAFF_STATUSES.PENDING) return 1;
  return 2;
}

function sortStaffList(list) {
  return [...list].sort((a, b) => {
    if (a.isRoot !== b.isRoot) return a.isRoot ? -1 : 1;
    const stA = getStatusSortRank(a.status);
    const stB = getStatusSortRank(b.status);
    if (stA !== stB) return stA - stB;
    const rankA = getRoleDisplayMeta(a.role).rank;
    const rankB = getRoleDisplayMeta(b.role).rank;
    if (rankA !== rankB) return rankA - rankB;
    return a.displayName.localeCompare(b.displayName, 'ar');
  });
}

function normalizeSessionRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const lastSeenAt =
    normalizeToDate(data.lastSeenAt) ||
    normalizeToDate(data.updatedAt) ||
    normalizeToDate(data.createdAt);
  const createdAt = normalizeToDate(data.createdAt);

  return {
    id: String(id || ''),
    deviceName: String(data.deviceName || data.label || data.platform || 'جهاز غير مسمّى').trim(),
    userAgent: String(data.userAgent || '').trim(),
    browser: String(data.browser || '').trim(),
    os: String(data.os || '').trim(),
    revoked: Boolean(data.revoked),
    lastSeenAt,
    createdAt,
    lastSeenMs: lastSeenAt ? lastSeenAt.getTime() : 0,
  };
}

function normalizeAuditRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  return {
    id: String(id || ''),
    actorUid: String(data.actorUid || ''),
    actorName: String(data.actorName || 'النظام').trim(),
    action: String(data.action || 'update').trim(),
    actionLabel: String(data.actionLabel || data.action || 'إجراء إداري').trim(),
    targetUid: String(data.targetUid || ''),
    targetName: String(data.targetName || '').trim(),
    summary: String(data.summary || '').trim(),
    severity: ['info', 'warning', 'danger'].includes(data.severity) ? data.severity : 'info',
    createdAt,
    createdAtMs: createdAt ? createdAt.getTime() : 0,
  };
}

// =============================================================================
// 4. سجل التدقيق الأمني غير القابل للتعديل (studio_audit)
// =============================================================================

export async function recordStaffAuditLog({
  action = 'staff_update',
  actionLabel = 'تحديث حوكمة الكادر',
  targetUid = '',
  targetName = '',
  summary = '',
  severity = 'info',
} = {}) {
  const actor = getActorInfo();
  if (!actor.uid) return;

  try {
    await fb.addDoc(fb.collection(fb.db, AUDIT_COLLECTION), {
      actorUid: actor.uid,
      actorName: actor.name,
      action: String(action).slice(0, 60),
      actionLabel: String(actionLabel).slice(0, 80),
      targetUid: String(targetUid || ''),
      targetName: String(targetName || '').slice(0, 80),
      summary: String(summary || '').slice(0, 300),
      severity,
      createdAt: fb.serverTimestamp(),
    });
  } catch {
    // لا يعطّل الإجراء الإداري الأساسي إذا تعذّر تسجيل اللوق
  }
}

export function subscribeStaffAuditLogs({ onData, onError, maxItems = 60 } = {}) {
  if (!appState.isAdmin()) {
    if (typeof onData === 'function') onData([]);
    return () => {};
  }

  const colRef = fb.collection(fb.db, AUDIT_COLLECTION);
  let activeUnsub = null;
  let closed = false;

  const attach = (q, allowFallback) => {
    if (closed) return;
    activeUnsub = fb.onSnapshot(
      q,
      (snap) => {
        if (closed) return;
        const list = snap.docs
          .map((d) => normalizeAuditRecord(d.id, d.data()))
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        if (typeof onData === 'function') onData(list);
      },
      (err) => {
        if (closed) return;
        if (allowFallback) {
          attach(fb.query(colRef, fb.limit(maxItems)), false);
          return;
        }
        if (typeof onError === 'function') onError(err);
      }
    );
  };

  attach(fb.query(colRef, fb.orderBy('createdAt', 'desc'), fb.limit(maxItems)), true);

  return () => {
    closed = true;
    if (typeof activeUnsub === 'function') {
      try {
        activeUnsub();
      } catch {
        // تجاهل
      }
    }
  };
}

// =============================================================================
// 5. الاشتراك اللحظي في قائمة الكادر وجلسات الأجهزة النشطة
// =============================================================================

export function subscribeStaffList({ onData, onError, maxItems = 150 } = {}) {
  const colRef = fb.collection(fb.db, STAFF_COLLECTION);
  let closed = false;

  const unsub = fb.onSnapshot(
    fb.query(colRef, fb.limit(maxItems)),
    (snap) => {
      if (closed) return;
      const list = sortStaffList(snap.docs.map((d) => normalizeStaffRecord(d.id, d.data())));
      if (typeof onData === 'function') onData(list);
    },
    (err) => {
      if (closed) return;
      if (typeof onError === 'function') onError(err);
    }
  );

  return () => {
    closed = true;
    try {
      unsub();
    } catch {
      // تجاهل
    }
  };
}

export function subscribeStaffSessions(uid, { onData, onError } = {}) {
  const targetUid = String(uid || '').trim();
  if (!targetUid || targetUid.startsWith('inv_')) return () => {};

  const subCol = fb.collection(fb.db, STAFF_COLLECTION, targetUid, 'sessions');
  let closed = false;

  const unsub = fb.onSnapshot(
    fb.query(subCol, fb.limit(30)),
    (snap) => {
      if (closed) return;
      const list = snap.docs
        .map((d) => normalizeSessionRecord(d.id, d.data()))
        .sort((a, b) => b.lastSeenMs - a.lastSeenMs);
      if (typeof onData === 'function') onData(list);
    },
    (err) => {
      if (closed) return;
      if (typeof onError === 'function') onError(err);
    }
  );

  return () => {
    closed = true;
    try {
      unsub();
    } catch {
      // تجاهل
    }
  };
}

// =============================================================================
// 6. عمليات الحوكمة: دعوة بالبريد (بدون UID)، تعديل، تجميد، مراجعة إلزامية، وحذف
// =============================================================================

async function findExistingStaffByEmail(email) {
  if (!email) return null;

  // 1) فحص وجود دعوة مسبقة بالمعرّف القياسي
  const inviteId = buildStaffInviteId(email);
  try {
    const invSnap = await fb.getDoc(fb.doc(fb.db, STAFF_COLLECTION, inviteId));
    if (invSnap.exists()) {
      return normalizeStaffRecord(invSnap.id, invSnap.data());
    }
  } catch {
    // تجاهل
  }

  // 2) فحص وجود عضو مفعّل سابقاً بنفس البريد الإلكتروني
  if (typeof fb.where === 'function' && typeof fb.getDocs === 'function') {
    try {
      const q = fb.query(
        fb.collection(fb.db, STAFF_COLLECTION),
        fb.where('email', '==', email),
        fb.limit(1)
      );
      const snap = await fb.getDocs(q);
      if (!snap.empty) {
        const first = snap.docs[0];
        return normalizeStaffRecord(first.id, first.data());
      }
    } catch {
      // تجاهل إذا لم يُضبط الاستعلام
    }
  }

  return null;
}

/**
 * إضافة عضو جديد عبر «دعوة البريد الإلكتروني» تلقائياً (بدون الحاجة لـ Firebase UID).
 * يفعل العضو حسابه تلقائياً بمجرد دخوله بحساب Google، مع إبقاء دعم UID اختيارياً إن مُرّر.
 */
export async function createStaffMember(input = {}) {
  const state = appState.getState();
  if (!canAccessStaffGovernance(state)) {
    throw new Error('لا تملك صلاحية إضافة أعضاء جدد إلى الكادر.');
  }

  const rawUid = String(input.uid || '').trim();
  const email = String(input.email || '').trim().toLowerCase();
  const displayName = String(input.displayName || '').trim();
  const role = STAFF_ROLE_OPTIONS.some((r) => r.id === input.role)
    ? input.role
    : STAFF_ROLES.CORRESPONDENT;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('أدخل بريداً إلكترونياً صالحاً (Gmail) لعضو الكادر.');
  }
  if (email === ROOT_EMAIL) {
    throw new Error('لا يمكن إنشاء دعوة مكررة لبريد المؤسس الجذري.');
  }
  if (displayName.length < 2) {
    throw new Error('أدخل الاسم الكامل للعضو (حرفين على الأقل).');
  }
  if (!canAssignRole(role, state)) {
    throw new Error('منح دور مطور المنصة محصور بمطوري المنصة فقط.');
  }

  const isInviteMode = !rawUid;
  if (!isInviteMode && (rawUid.length < 6 || /\s|\//.test(rawUid))) {
    throw new Error('معرّف المستخدم (UID) غير صالح؛ اتركه فارغاً للتفعيل التلقائي عبر Google.');
  }

  // منع التكرار سواء كدعوة معلّقة أو عضو نشط
  const duplicateByEmail = await findExistingStaffByEmail(email);
  if (duplicateByEmail) {
    throw new Error(
      isPendingInviteMember(duplicateByEmail)
        ? 'توجد دعوة معلّقة بالفعل لهذا البريد الإلكتروني؛ يمكنك نسخ رابط الدعوة مباشرة من بطاقته.'
        : 'يوجد عضو مسجّل بالفعل في الكادر بهذا البريد الإلكتروني.'
    );
  }

  const docId = isInviteMode ? buildStaffInviteId(email) : rawUid;
  const ref = fb.doc(fb.db, STAFF_COLLECTION, docId);
  const existing = await fb.getDoc(ref);
  if (existing.exists()) {
    throw new Error('يوجد سجل مطابق بالفعل في دليل الكادر.');
  }

  const actor = getActorInfo(state);
  const basePerms = buildDefaultPermissionsForRole(role);
  const rawInputPerms =
    input.permissions && typeof input.permissions === 'object' ? input.permissions : {};
  const cleanPerms = {};
  for (const def of getAllPermissionDefinitions()) {
    cleanPerms[def.key] =
      role === STAFF_ROLES.DEVELOPER
        ? true
        : Boolean(
            Object.prototype.hasOwnProperty.call(rawInputPerms, def.key)
              ? rawInputPerms[def.key]
              : basePerms[def.key]
          );
  }

  const payload = {
    uid: docId,
    email,
    displayName: displayName.slice(0, 80),
    jobTitle: String(input.jobTitle || '').trim().slice(0, 80),
    bio: String(input.bio || '').trim().slice(0, 400),
    whatsapp: String(input.whatsapp || '').trim().slice(0, 30),
    photoUrl: String(input.photoUrl || '').trim(),
    role,
    status: isInviteMode
      ? STAFF_STATUSES.PENDING
      : input.status === STAFF_STATUSES.FROZEN
      ? STAFF_STATUSES.FROZEN
      : STAFF_STATUSES.ACTIVE,
    isInvite: isInviteMode,
    forceReview: role === STAFF_ROLES.DEVELOPER ? false : Boolean(input.forceReview),
    publicWriterEnabled: Boolean(input.publicWriterEnabled),
    permissions: cleanPerms,
    freezeReason: '',
    createdByUid: actor.uid,
    createdByName: actor.name,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    createdAt: fb.serverTimestamp(),
    updatedAt: fb.serverTimestamp(),
  };

  if (typeof fb.setDoc !== 'function') {
    throw new Error('دالة setDoc غير متوفرة في إعدادات Firebase.');
  }
  await fb.setDoc(ref, payload);

  // لا ننشئ بطاقة public_writers للدعوة المعلّقة قبل أن يفعّل العضو حسابه بمعرّفه الحقيقي
  if (!isInviteMode && payload.publicWriterEnabled) {
    await syncPublicWriterProfile(docId, payload, true);
  }

  await recordStaffAuditLog({
    action: isInviteMode ? 'staff_invite_create' : 'staff_create',
    actionLabel: isInviteMode ? 'إصدار دعوة انضمام بالبريد' : 'إضافة عضو جديد للكادر',
    targetUid: docId,
    targetName: displayName,
    summary: isInviteMode
      ? `دعوة ${displayName} (${email}) بدور ${getRoleDisplayMeta(role).label} — بانتظار التفعيل عبر Google.`
      : `إضافة ${displayName} (${email}) بدور ${getRoleDisplayMeta(role).label}.`,
    severity: 'info',
  });

  const normalizedMember = normalizeStaffRecord(docId, payload);

  return {
    ok: true,
    uid: docId,
    isInvite: isInviteMode,
    member: normalizedMember,
    inviteMessage: buildStaffWelcomeMessage(normalizedMember),
  };
}

/**
 * تحديث بيانات وحوكمة وصلاحيات عضو كادر (أو دعوة بانتظار التفعيل).
 */
export async function updateStaffGovernance(targetMember, patch = {}) {
  const state = appState.getState();
  if (!canEditTargetMember(targetMember, state)) {
    throw new Error('لا تملك صلاحية تعديل هذا الحساب أو أن الحساب محصّن.');
  }

  const nextRole =
    patch.role && STAFF_ROLE_OPTIONS.some((r) => r.id === patch.role)
      ? patch.role
      : targetMember.role;

  if (!canAssignRole(nextRole, state)) {
    throw new Error('لا تملك صلاحية الترقية إلى دور مطور المنصة.');
  }

  const actor = getActorInfo(state);
  const updateData = {
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  };

  if (typeof patch.displayName === 'string' && patch.displayName.trim().length >= 2) {
    updateData.displayName = patch.displayName.trim().slice(0, 80);
  }
  if (typeof patch.jobTitle === 'string') {
    updateData.jobTitle = patch.jobTitle.trim().slice(0, 80);
  }
  if (typeof patch.bio === 'string') {
    updateData.bio = patch.bio.trim().slice(0, 400);
  }
  if (typeof patch.whatsapp === 'string') {
    updateData.whatsapp = patch.whatsapp.trim().slice(0, 30);
  }

  if (!isRootMember(targetMember)) {
    updateData.role = nextRole;
    if (patch.permissions && typeof patch.permissions === 'object') {
      const cleanPerms = {};
      for (const def of getAllPermissionDefinitions()) {
        cleanPerms[def.key] =
          nextRole === STAFF_ROLES.DEVELOPER ? true : Boolean(patch.permissions[def.key]);
      }
      updateData.permissions = cleanPerms;
    }
    if (typeof patch.forceReview === 'boolean') {
      updateData.forceReview = nextRole === STAFF_ROLES.DEVELOPER ? false : patch.forceReview;
    }
  }

  if (typeof patch.publicWriterEnabled === 'boolean') {
    updateData.publicWriterEnabled = patch.publicWriterEnabled;
  }

  await fb.updateDoc(fb.doc(fb.db, STAFF_COLLECTION, targetMember.uid), updateData);

  if (typeof patch.publicWriterEnabled === 'boolean' && !isPendingInviteMember(targetMember)) {
    await syncPublicWriterProfile(
      targetMember.uid,
      {
        displayName: updateData.displayName || targetMember.displayName,
        jobTitle: updateData.jobTitle ?? targetMember.jobTitle,
        bio: updateData.bio ?? targetMember.bio,
        photoUrl: targetMember.photoUrl,
      },
      patch.publicWriterEnabled
    );
  }

  const roleChanged = nextRole !== targetMember.role;
  await recordStaffAuditLog({
    action: roleChanged ? 'staff_role_change' : 'staff_permissions_update',
    actionLabel: roleChanged ? 'تغيير دور عضو كادر' : 'تحديث صلاحيات وبيانات عضو',
    targetUid: targetMember.uid,
    targetName: updateData.displayName || targetMember.displayName,
    summary: roleChanged
      ? `تغيير الدور إلى ${getRoleDisplayMeta(nextRole).label} وتحديث الصلاحيات.`
      : 'تحديث بيانات وصلاحيات العضو في لوحة الحوكمة.',
    severity: roleChanged ? 'warning' : 'info',
  });

  return { ok: true, uid: targetMember.uid };
}

/**
 * تجميد أو إعادة تنشيط حساب عضو كادر مع تسجيل سبب التجميد في سجل التدقيق.
 */
export async function setStaffAccountStatus(targetMember, nextStatus, { reason = '' } = {}) {
  const state = appState.getState();
  const actor = getActorInfo(state);

  if (!canEditTargetMember(targetMember, state)) {
    throw new Error('لا تملك صلاحية تغيير حالة هذا الحساب.');
  }
  if (isPendingInviteMember(targetMember)) {
    throw new Error(
      'هذه دعوة بانتظار دخول العضو الأول عبر Google؛ لإلغائها استخدم زر «إلغاء الدعوة».'
    );
  }
  if (isRootMember(targetMember)) {
    throw new Error('حساب المؤسس الجذري محصّن ولا يمكن تجميده.');
  }
  if (targetMember.uid === actor.uid && nextStatus === STAFF_STATUSES.FROZEN) {
    throw new Error('لا يمكنك تجميد حسابك الشخصي أثناء عملك عليه.');
  }

  const normalizedStatus =
    nextStatus === STAFF_STATUSES.FROZEN ? STAFF_STATUSES.FROZEN : STAFF_STATUSES.ACTIVE;
  const cleanReason = String(reason || '').trim().slice(0, 220);

  await fb.updateDoc(fb.doc(fb.db, STAFF_COLLECTION, targetMember.uid), {
    status: normalizedStatus,
    freezeReason: normalizedStatus === STAFF_STATUSES.FROZEN ? cleanReason : '',
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  await recordStaffAuditLog({
    action: normalizedStatus === STAFF_STATUSES.FROZEN ? 'staff_freeze' : 'staff_activate',
    actionLabel:
      normalizedStatus === STAFF_STATUSES.FROZEN ? 'تجميد حساب عضو كادر' : 'إعادة تنشيط حساب عضو',
    targetUid: targetMember.uid,
    targetName: targetMember.displayName,
    summary:
      normalizedStatus === STAFF_STATUSES.FROZEN
        ? `تجميد الحساب${cleanReason ? ` — السبب: ${cleanReason}` : ''}.`
        : 'إعادة تنشيط الحساب والسماح بالدخول للاستوديو.',
    severity: normalizedStatus === STAFF_STATUSES.FROZEN ? 'danger' : 'info',
  });

  return { ok: true, status: normalizedStatus };
}

/**
 * تفعيل أو إلغاء «المراجعة الإلزامية» (forceReview) لعضو كادر.
 */
export async function setStaffForceReview(targetMember, enabled) {
  const state = appState.getState();
  if (!canEditTargetMember(targetMember, state)) {
    throw new Error('لا تملك صلاحية تعديل وضع المراجعة لهذا الحساب.');
  }
  if (isRootMember(targetMember) || targetMember.role === STAFF_ROLES.DEVELOPER) {
    throw new Error('لا يُطبّق وضع المراجعة الإلزامية على حسابات المطورين.');
  }

  const actor = getActorInfo(state);
  const flag = Boolean(enabled);

  await fb.updateDoc(fb.doc(fb.db, STAFF_COLLECTION, targetMember.uid), {
    forceReview: flag,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  await recordStaffAuditLog({
    action: 'staff_force_review',
    actionLabel: flag ? 'تفعيل المراجعة الإلزامية' : 'إلغاء المراجعة الإلزامية',
    targetUid: targetMember.uid,
    targetName: targetMember.displayName,
    summary: flag
      ? 'إلزام العضو بإرسال جميع مواده إلى غرفة المراجعة قبل النشر.'
      : 'إلغاء قيد المراجعة الإلزامية عن العضو.',
    severity: flag ? 'warning' : 'info',
  });

  return { ok: true, forceReview: flag };
}

/**
 * مزامنة أو إخفاء ملف العضو في الزاوية العامة «أقلام حجرية برس» (public_writers).
 */
export async function syncPublicWriterProfile(uid, profile = {}, visible = true) {
  const targetUid = String(uid || '').trim();
  if (!targetUid || targetUid.startsWith('inv_')) return;

  const ref = fb.doc(fb.db, PUBLIC_WRITERS_COLLECTION, targetUid);
  try {
    if (!visible) {
      await fb.deleteDoc(ref);
      return;
    }

    if (typeof fb.setDoc === 'function') {
      await fb.setDoc(
        ref,
        {
          displayName: String(profile.displayName || '').trim().slice(0, 80),
          jobTitle: String(profile.jobTitle || '').trim().slice(0, 80),
          bio: String(profile.bio || '').trim().slice(0, 400),
          photoUrl: String(profile.photoUrl || '').trim(),
          updatedAt: fb.serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch {
    // لا يعطّل حفظ سجل الكادر الأساسي
  }
}

/**
 * طرد جلسة جهاز واحد أو جميع الجلسات النشطة لعضو كادر عن بُعد.
 */
export async function revokeStaffSession(targetMember, sessionId) {
  const state = appState.getState();
  if (!appState.isAdmin(state) || isRootMember(targetMember)) {
    throw new Error('طرد الجلسات عن بُعد محصور بالإدارة ولا يشمل المؤسس الجذري.');
  }

  const sId = String(sessionId || '').trim();
  if (!sId) throw new Error('معرّف الجلسة غير صالح.');

  await fb.deleteDoc(fb.doc(fb.db, STAFF_COLLECTION, targetMember.uid, 'sessions', sId));

  await recordStaffAuditLog({
    action: 'staff_session_revoke',
    actionLabel: 'طرد جهاز متصل عن بُعد',
    targetUid: targetMember.uid,
    targetName: targetMember.displayName,
    summary: `إنهاء الجلسة (${sId.slice(0, 12)}) عن بُعد.`,
    severity: 'warning',
  });

  return { ok: true };
}

export async function revokeAllStaffSessions(targetMember, sessionsList = []) {
  const state = appState.getState();
  if (!appState.isAdmin(state) || isRootMember(targetMember)) {
    throw new Error('إنهاء جميع الجلسات محصور بالإدارة ولا يشمل المؤسس الجذري.');
  }

  let count = 0;
  for (const s of sessionsList) {
    if (!s?.id) continue;
    try {
      await fb.deleteDoc(fb.doc(fb.db, STAFF_COLLECTION, targetMember.uid, 'sessions', s.id));
      count += 1;
    } catch {
      // استمر لبقية الجلسات
    }
  }

  if (count > 0) {
    await recordStaffAuditLog({
      action: 'staff_sessions_revoke_all',
      actionLabel: 'إنهاء جميع جلسات عضو عن بُعد',
      targetUid: targetMember.uid,
      targetName: targetMember.displayName,
      summary: `تم إنهاء ${count} جلسة نشطة للعضو عن بُعد.`,
      severity: 'danger',
    });
  }

  return { ok: true, count };
}

/**
 * الحذف النهائي لملف عضو كادر أو إلغاء دعوة معلّقة (مع حماية المؤسس الجذري وتسجيل التدقيق).
 */
export async function deleteStaffMember(targetMember) {
  const state = appState.getState();
  if (!canDeleteTargetMember(targetMember, state)) {
    throw new Error('لا تملك صلاحية حذف هذا العضو أو إلغاء دعوته.');
  }

  const wasPending = isPendingInviteMember(targetMember);

  await fb.deleteDoc(fb.doc(fb.db, STAFF_COLLECTION, targetMember.uid));
  if (!wasPending) {
    await syncPublicWriterProfile(targetMember.uid, {}, false);
  }

  await recordStaffAuditLog({
    action: wasPending ? 'staff_invite_cancel' : 'staff_delete',
    actionLabel: wasPending ? 'إلغاء دعوة انضمام معلّقة' : 'حذف ملف عضو كادر نهائياً',
    targetUid: targetMember.uid,
    targetName: targetMember.displayName,
    summary: wasPending
      ? `إلغاء دعوة ${targetMember.displayName} (${targetMember.email}) قبل التفعيل.`
      : `حذف ملف ${targetMember.displayName} (${targetMember.email}) نهائياً من دليل الكادر.`,
    severity: wasPending ? 'warning' : 'danger',
  });

  return { ok: true, uid: targetMember.uid };
}

/**
 * بناء رسالة دعوة رسمية فخمة جاهزة للنسخ وإرسالها عبر واتساب (صفر إيموجي).
 */
export function buildStaffWelcomeMessage(member) {
  const studioName =
    appState.getState().settings?.branding?.studioName ||
    constants.ORG_INFO?.studioName ||
    'استوديو حجرية برس';
  const studioUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : '';
  const roleLabel = getRoleDisplayMeta(member.role).label;
  const isPending = isPendingInviteMember(member);

  if (isPending) {
    return [
      `*دعوة انضمام رسمية — ${studioName}*`,
      '━━━━━━━━━━━━━━━━━━',
      `الأستاذ/ة *${member.displayName}* المحترم/ة،`,
      `يسعدنا انضمامك إلى الكادر التحريري في *${studioName}*، وقد تم اعتماد دعوتك وتجهيز صلاحياتك الكاملة مسبقاً.`,
      '',
      `*الصفة المعتمدة:* ${roleLabel}`,
      member.jobTitle ? `*المسمى الوظيفي:* ${member.jobTitle}` : '',
      `*البريد المصرح له بالدخول:* ${member.email}`,
      studioUrl ? `*رابط الدخول المباشر:*\n${studioUrl}` : '',
      '',
      '*خطوات التفعيل الفوري (دون كلمة مرور):*',
      '1. افتح رابط الاستوديو أعلاه من متصفح هاتفك.',
      `2. اضغط على «الدخول بحساب Google» واختر البريد (${member.email}).`,
      '3. سيتفعّل حسابك وصلاحياتك تلقائياً فور الدخول.',
      '4. يُنصح بتثبيت الاستوديو على الشاشة الرئيسية وتفعيل قفل البصمة من «حسابي والأمان».',
      '━━━━━━━━━━━━━━━━━━',
      `إدارة التحرير — ${studioName}`,
    ]
      .filter((line) => line !== '')
      .join('\n');
  }

  return [
    `*تأكيد تفعيل الحساب — ${studioName}*`,
    '━━━━━━━━━━━━━━━━━━',
    `أهلاً بك يا *${member.displayName}* في فريق *${studioName}*.`,
    `*الدور التحريري:* ${roleLabel}`,
    `*بريد الدخول عبر Google:* ${member.email}`,
    studioUrl ? `*رابط الاستوديو:*\n${studioUrl}` : '',
    'يُرجى تثبيت الاستوديو على شاشة هاتفك وتفعيل البصمة أو رمز PIN من «حسابي والأمان».',
    '━━━━━━━━━━━━━━━━━━',
  ]
    .filter(Boolean)
    .join('\n');
}

// === END OF js/services/staff-service.js ===
