// =============================================================================
// وحدة المصادقة والفتح الفوري وحوكمة الجلسات — استوديو حجرية برس (Hujariya Press)
// حفظ ثقة الجهاز للإقلاع المباشر (مع بيانات البصمة و PIN) + تفعيل تلقائي لدعوات Google
// تحقق صامت بالخلفية + مراقبة التجميد والطرد عن بُعد
// =============================================================================

import {
  COLLECTIONS,
  DEFAULT_SECTIONS,
  DEFAULT_SUGGESTED_SOURCES,
  ORG_INFO,
  ROLES,
  RTDB_PATHS,
  STAFF_STATUSES,
  SYSTEM_SETTING_DOCS,
  buildDefaultPermissionsForRole,
} from '../config/constants.js';
import {
  auth,
  db,
  deleteDoc,
  doc,
  ensureAuthPersistence,
  getDoc,
  getRedirectResult,
  googleProvider,
  onAuthStateChanged,
  onSnapshot,
  rtdb,
  rtdbOnValue,
  rtdbRef,
  rtdbSet,
  rtdbUpdate,
  serverTimestamp,
  setDoc,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateDoc,
} from '../config/firebase-config.js';
import {
  getOrCreateDeviceSessionId,
  getState,
  resetAuthState,
  updateSection,
  updateSystemSettings,
} from './state.js';
import { showToast } from './ui.js';

let authUnsubscribe = null;
let staffUnsubscribe = null;
let sessionUnsubscribe = null;
let settingsUnsubscribers = [];
let initialized = false;
let sessionRegisteredForUid = '';

const CHAT_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TRUSTED_SESSION_KEY = 'hp_trusted_session_v1';
const REDIRECT_PENDING_KEY = 'hp_auth_redirect_pending';
const TRUSTED_SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 يوماً

// =============================================================================
// 1. إدارة بطاقة الجلسة الموثوقة على الجهاز (Instant-Open)
// =============================================================================

function serializeStaffForTrustedCache(staffData, uid, email) {
  if (!staffData || typeof staffData !== 'object') return null;
  return {
    uid: uid || staffData.uid || '',
    staffCode: staffData.staffCode || buildStaffCode(uid),
    email: String(staffData.email || email || '').trim().toLowerCase(),
    displayName: String(staffData.displayName || '').trim(),
    jobTitle: String(staffData.jobTitle || '').trim(),
    bio: String(staffData.bio || '').trim(),
    photoUrl: String(staffData.photoUrl || '').trim(),
    whatsapp: String(staffData.whatsapp || '').trim(),
    role: staffData.role || ROLES.CORRESPONDENT,
    status: staffData.status || STAFF_STATUSES.ACTIVE,
    forceReview: staffData.forceReview === true,
    isVerified: staffData.isVerified === true,
    publicWriterEnabled: staffData.publicWriterEnabled === true,
    showInPublicWriters:
      staffData.showInPublicWriters === true || staffData.publicWriterEnabled === true,
    chatId: String(staffData.chatId || '').trim(),
    permissions:
      staffData.permissions && typeof staffData.permissions === 'object'
        ? { ...staffData.permissions }
        : buildDefaultPermissionsForRole(staffData.role || ROLES.CORRESPONDENT),
    passkeyEnabled: staffData.passkeyEnabled === true,
    passkeyMeta:
      staffData.passkeyMeta && typeof staffData.passkeyMeta === 'object'
        ? { ...staffData.passkeyMeta }
        : null,
    pinHash: String(staffData.pinHash || '').trim(),
    pinSalt: String(staffData.pinSalt || '').trim(),
    pushPrefs:
      staffData.pushPrefs && typeof staffData.pushPrefs === 'object'
        ? { ...staffData.pushPrefs }
        : { enabled: false, hideSecretPreview: true },
  };
}

/**
 * قراءة بطاقة الجلسة الموثوقة المحفوظة محلياً للفتح الفوري دون انتظار.
 */
export function readTrustedSessionCache() {
  try {
    const raw = window.localStorage.getItem(TRUSTED_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    const savedAt = Number(parsed.savedAt) || 0;
    if (!savedAt || Date.now() - savedAt > TRUSTED_SESSION_MAX_AGE_MS) {
      window.localStorage.removeItem(TRUSTED_SESSION_KEY);
      return null;
    }

    if (!parsed.user?.uid || !parsed.staff?.uid) return null;
    if (parsed.staff.status !== STAFF_STATUSES.ACTIVE && !isRootEmail(parsed.user.email)) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function hasTrustedSessionCache() {
  return Boolean(readTrustedSessionCache());
}

function writeTrustedSessionCache(userObj, staffObj) {
  if (!userObj?.uid || !staffObj) return;
  const cleanStaff = serializeStaffForTrustedCache(staffObj, userObj.uid, userObj.email);
  if (!cleanStaff) return;

  try {
    window.localStorage.setItem(
      TRUSTED_SESSION_KEY,
      JSON.stringify({
        user: {
          uid: userObj.uid,
          email: String(userObj.email || '').trim().toLowerCase(),
          displayName: userObj.displayName || cleanStaff.displayName || '',
          photoURL: userObj.photoURL || cleanStaff.photoUrl || '',
          emailVerified: userObj.emailVerified === true,
        },
        staff: cleanStaff,
        savedAt: Date.now(),
      })
    );
  } catch {
    // تجاهل قيود التخزين في أوضاع التصفح المقيدة
  }
}

export function clearTrustedSessionCache() {
  try {
    window.localStorage.removeItem(TRUSTED_SESSION_KEY);
  } catch {
    // تجاهل
  }
}

function markRedirectPending(pending) {
  try {
    if (pending) {
      window.sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
    } else {
      window.sessionStorage.removeItem(REDIRECT_PENDING_KEY);
    }
  } catch {
    // تجاهل
  }
}

function isRedirectPending() {
  try {
    return window.sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

// =============================================================================
// 2. أدوات مساعدة للمصادقة والمعرّفات والأجهزة
// =============================================================================

function isRootEmail(email) {
  return (
    typeof email === 'string' &&
    email.trim().toLowerCase() === ORG_INFO.rootAdminEmail.toLowerCase()
  );
}

/**
 * توليد معرّف مراسلات سري مقروء وخالٍ من الأحرف الملتبسة (مثل HP-7K4M-9P2Q).
 */
export function generateSecretChatId() {
  const bytes = new Uint8Array(8);
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  let partA = '';
  let partB = '';
  for (let i = 0; i < 4; i += 1) {
    partA += CHAT_ID_ALPHABET[bytes[i] % CHAT_ID_ALPHABET.length];
    partB += CHAT_ID_ALPHABET[bytes[i + 4] % CHAT_ID_ALPHABET.length];
  }
  return `HP-${partA}-${partB}`;
}

function buildStaffCode(uid) {
  const clean = String(uid || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 8)
    .toUpperCase();
  return `STF-${clean || 'ROOT'}`;
}

function detectDeviceDescriptor() {
  const ua = navigator.userAgent || '';
  let os = 'جهاز غير محدد';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'متصفح';
  if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/EdgA?|EdgiOS/i.test(ua)) browser = 'Edge';
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/Chrome|CriOS/i.test(ua)) browser = 'Chrome';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);

  return {
    label: `${os} — ${browser}`,
    os,
    browser,
    deviceType: isMobile ? 'mobile' : 'desktop',
    userAgent: ua.slice(0, 220),
  };
}

function serializeFirebaseUser(fbUser) {
  if (!fbUser) return null;
  return {
    uid: fbUser.uid,
    email: (fbUser.email || '').trim().toLowerCase(),
    displayName: fbUser.displayName || '',
    photoURL: fbUser.photoURL || '',
    emailVerified: fbUser.emailVerified === true,
  };
}

export function mapAuthErrorToArabic(err) {
  const code = err?.code || '';

  switch (code) {
    case 'auth/unauthorized-domain':
      return `النطاق الحالي (${window.location.hostname}) غير مضاف في قائمة Authorized Domains داخل Firebase Auth.`;
    case 'auth/popup-closed-by-user':
      return 'أُغلقت نافذة تسجيل الدخول قبل إتمام العملية.';
    case 'auth/cancelled-popup-request':
      return 'تم إلغاء نافذة الدخول السابقة بطلب جديد.';
    case 'auth/popup-blocked':
      return 'حظر المتصفح النافذة المنبثقة؛ جارٍ التحويل التلقائي لوضع الدخول المباشر.';
    case 'auth/network-request-failed':
      return 'تعذّر الاتصال بخوادم المصادقة. تحقق من اتصال الإنترنت وحاول مجدداً.';
    case 'auth/too-many-requests':
      return 'تم تعليق محاولات الدخول مؤقتاً لكثرة المحاولات؛ انتظر دقيقة ثم حاول مجدداً.';
    case 'auth/user-disabled':
      return 'هذا الحساب موقوف من قِبل مدير المصادقة.';
    case 'auth/account-exists-with-different-credential':
      return 'يوجد حساب مرتبط بنفس البريد بوسيلة دخول مختلفة.';
    default:
      return err?.message || 'حدث خطأ غير متوقع أثناء تسجيل الدخول.';
  }
}

// =============================================================================
// 3. مزامنة دليل الكادر في RTDB وتهيئة المؤسس الجذري وتفعيل دعوات البريد
// =============================================================================

export async function syncStaffDirectoryToRtdb(uid, staffData) {
  if (!uid || !staffData) return;

  const perms = staffData.permissions || {};
  const payload = {
    email: (staffData.email || '').trim().toLowerCase(),
    displayName: staffData.displayName || '',
    role: staffData.role || ROLES.CORRESPONDENT,
    status: staffData.status || STAFF_STATUSES.ACTIVE,
    chatId: staffData.chatId || '',
    canUseSecretChat: perms.canUseSecretChat === true || staffData.role === ROLES.DEVELOPER,
    canManageBreaking: perms.canManageBreaking === true || staffData.role === ROLES.DEVELOPER,
    canDelegatePermissions:
      perms.canDelegatePermissions === true || staffData.role === ROLES.DEVELOPER,
    updatedAt: Date.now(),
  };

  try {
    await rtdbUpdate(rtdbRef(rtdb, `${RTDB_PATHS.STAFF_DIRECTORY}/${uid}`), payload);
    if (payload.chatId) {
      await rtdbSet(rtdbRef(rtdb, `${RTDB_PATHS.CHAT_ID_LOOKUP}/${payload.chatId}`), {
        uid,
        displayName: payload.displayName,
        updatedAt: Date.now(),
      });
    }
  } catch {
    // عدم تعطيل الدخول في حال تقييد مؤقت بقاعدة RTDB
  }
}

/**
 * فحص وتفعيل دعوة البريد الإلكتروني المعلّقة (`staff/inv_<email>`) تلقائياً
 * عند أول دخول للعضو عبر حساب Google الموثّق، دون الحاجة لإدخال UID يدوياً.
 */
async function tryActivatePendingStaffInvite(fbUser) {
  const email = String(fbUser?.email || '').trim().toLowerCase();
  if (!fbUser?.uid || !email || fbUser.emailVerified !== true) {
    return null;
  }

  const inviteId = `inv_${email}`;
  const inviteRef = doc(db, COLLECTIONS.STAFF, inviteId);

  let inviteSnap = null;
  try {
    inviteSnap = await getDoc(inviteRef);
  } catch {
    return null;
  }

  if (!inviteSnap || !inviteSnap.exists()) {
    return null;
  }

  const inviteData = inviteSnap.data() || {};
  if (
    inviteData.status !== 'pending' ||
    String(inviteData.email || '').trim().toLowerCase() !== email
  ) {
    return null;
  }

  const role = inviteData.role || ROLES.CORRESPONDENT;
  // نسخ خريطة الصلاحيات حرفياً لتتطابق مع شرط الأمان matchesPendingInvite في Firestore Rules
  const exactPermissions =
    inviteData.permissions && typeof inviteData.permissions === 'object'
      ? { ...inviteData.permissions }
      : {};
  const displayName =
    String(inviteData.displayName || '').trim() ||
    fbUser.displayName ||
    email.split('@')[0] ||
    'عضو كادر';
  const photoUrl = String(inviteData.photoUrl || fbUser.photoURL || '').trim();
  const chatId = String(inviteData.chatId || '').trim() || generateSecretChatId();
  const publicWriterEnabled = inviteData.publicWriterEnabled === true;

  const activatedDoc = {
    uid: fbUser.uid,
    staffCode: String(inviteData.staffCode || '').trim() || buildStaffCode(fbUser.uid),
    email,
    displayName,
    jobTitle: String(inviteData.jobTitle || '').trim(),
    bio: String(inviteData.bio || '').trim(),
    photoUrl,
    whatsapp: String(inviteData.whatsapp || '').trim(),
    role,
    status: STAFF_STATUSES.ACTIVE,
    isInvite: false,
    forceReview: inviteData.forceReview === true,
    publicWriterEnabled,
    showInPublicWriters: publicWriterEnabled,
    isVerified: true,
    chatId,
    permissions: exactPermissions,
    freezeReason: '',
    passkeyEnabled: false,
    passkeyMeta: null,
    pinHash: '',
    pinSalt: '',
    pushPrefs: {
      enabled: false,
      hideSecretPreview: true,
    },
    createdByUid: String(inviteData.createdByUid || ''),
    createdByName: String(inviteData.createdByName || ''),
    updatedByUid: fbUser.uid,
    updatedByName: displayName,
    createdAt: serverTimestamp(),
    activatedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    lastLoginAt: serverTimestamp(),
  };

  const staffRef = doc(db, COLLECTIONS.STAFF, fbUser.uid);
  await setDoc(staffRef, activatedDoc);

  // إزالة وثيقة الدعوة المؤقتة فور اعتماد الملف الرسمي بمعرّف المستخدم الحقيقي
  await deleteDoc(inviteRef).catch(() => {});

  // إنشاء بطاقة «أقلام حجرية برس» تلقائياً إذا كانت مفعّلة في الدعوة
  if (publicWriterEnabled) {
    const publicWritersCol = COLLECTIONS.PUBLIC_WRITERS || 'public_writers';
    await setDoc(
      doc(db, publicWritersCol, fbUser.uid),
      {
        displayName,
        jobTitle: activatedDoc.jobTitle,
        bio: activatedDoc.bio,
        photoUrl,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    ).catch(() => {});
  }

  syncStaffDirectoryToRtdb(fbUser.uid, activatedDoc).catch(() => {});

  showToast(`أهلاً بك يا ${displayName}! تم تفعيل حسابك وصلاحياتك تلقائياً.`, {
    type: 'success',
    duration: 4500,
  });

  return activatedDoc;
}

async function ensureRootFounderBootstrapped(fbUser) {
  const staffRef = doc(db, COLLECTIONS.STAFF, fbUser.uid);
  const snap = await getDoc(staffRef);

  const rootPerms = buildDefaultPermissionsForRole(ROLES.DEVELOPER);

  if (!snap.exists()) {
    const chatId = generateSecretChatId();
    const initialDoc = {
      uid: fbUser.uid,
      staffCode: buildStaffCode(fbUser.uid),
      email: (fbUser.email || ORG_INFO.rootAdminEmail).trim().toLowerCase(),
      displayName: fbUser.displayName || 'مؤسس حجرية برس',
      jobTitle: 'مؤسس ومطور المنظومة',
      bio: `المطور الأعلى لمنظومة ${ORG_INFO.platformName}.`,
      photoUrl: fbUser.photoURL || '',
      whatsapp: '',
      role: ROLES.DEVELOPER,
      status: STAFF_STATUSES.ACTIVE,
      forceReview: false,
      isVerified: true,
      showInPublicWriters: false,
      chatId,
      permissions: rootPerms,
      passkeyEnabled: false,
      passkeyMeta: null,
      pinHash: '',
      pinSalt: '',
      pushPrefs: {
        enabled: false,
        hideSecretPreview: true,
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      lastLoginAt: serverTimestamp(),
    };

    await setDoc(staffRef, initialDoc);
    await syncStaffDirectoryToRtdb(fbUser.uid, initialDoc);
    await seedDefaultSystemSettingsIfMissing();
    return initialDoc;
  }

  const existing = snap.data() || {};
  const updates = {
    lastLoginAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  let needsFix = false;
  if (existing.role !== ROLES.DEVELOPER) {
    updates.role = ROLES.DEVELOPER;
    needsFix = true;
  }
  if (existing.status !== STAFF_STATUSES.ACTIVE) {
    updates.status = STAFF_STATUSES.ACTIVE;
    needsFix = true;
  }
  if (!existing.chatId) {
    updates.chatId = generateSecretChatId();
    needsFix = true;
  }
  if (!existing.staffCode) {
    updates.staffCode = buildStaffCode(fbUser.uid);
    needsFix = true;
  }
  if (!existing.permissions || typeof existing.permissions !== 'object') {
    updates.permissions = rootPerms;
    needsFix = true;
  }

  updateDoc(staffRef, updates).catch(() => {});

  const merged = {
    ...existing,
    ...updates,
    uid: fbUser.uid,
    email: existing.email || fbUser.email || ORG_INFO.rootAdminEmail,
    permissions: existing.permissions || rootPerms,
  };

  if (needsFix || !existing.chatId) {
    syncStaffDirectoryToRtdb(fbUser.uid, merged).catch(() => {});
  }

  seedDefaultSystemSettingsIfMissing().catch(() => {});
  return merged;
}

async function seedDefaultSystemSettingsIfMissing() {
  const domainsRef = doc(db, COLLECTIONS.SYSTEM_SETTINGS, SYSTEM_SETTING_DOCS.DOMAINS);
  const domainsSnap = await getDoc(domainsRef).catch(() => null);
  if (domainsSnap && !domainsSnap.exists()) {
    await setDoc(domainsRef, {
      studioOrigin: window.location.origin,
      publicOrigin: ORG_INFO.publicOrigin,
      allowedOrigins: Array.from(
        new Set([
          window.location.origin,
          ORG_INFO.publicOrigin,
          'https://studio.rawi-ye.com',
        ])
      ),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  const sectionsRef = doc(db, COLLECTIONS.SYSTEM_SETTINGS, SYSTEM_SETTING_DOCS.SECTIONS);
  const sectionsSnap = await getDoc(sectionsRef).catch(() => null);
  if (sectionsSnap && !sectionsSnap.exists()) {
    await setDoc(sectionsRef, {
      sections: DEFAULT_SECTIONS.map((s) => ({
        id: s.id,
        name: s.name,
        subcategories: [...s.subcategories],
      })),
      suggestedSources: [...DEFAULT_SUGGESTED_SOURCES],
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  const emergencyRef = doc(db, COLLECTIONS.SYSTEM_SETTINGS, SYSTEM_SETTING_DOCS.EMERGENCY);
  const emergencySnap = await getDoc(emergencyRef).catch(() => null);
  if (emergencySnap && !emergencySnap.exists()) {
    await setDoc(emergencyRef, {
      active: false,
      themeId: 'crimson',
      title: 'حالة طوارئ تحريرية',
      message: '',
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  await rtdbUpdate(rtdbRef(rtdb, RTDB_PATHS.SYSTEM_FLAGS), {
    initializedAt: Date.now(),
  }).catch(() => {});
}

// =============================================================================
// 4. تسجيل جلسة الجهاز ومراقبة الطرد الفوري عن بُعد والتجميد
// =============================================================================

async function registerCurrentDeviceSession(uid) {
  const sessionId = getOrCreateDeviceSessionId();
  const device = detectDeviceDescriptor();
  const sessionRef = doc(db, COLLECTIONS.STAFF, uid, 'sessions', sessionId);

  await setDoc(
    sessionRef,
    {
      sessionId,
      uid,
      label: device.label,
      os: device.os,
      browser: device.browser,
      deviceType: device.deviceType,
      userAgent: device.userAgent,
      origin: window.location.origin,
      revoked: false,
      lastSeenAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    },
    { merge: true }
  );

  sessionRegisteredForUid = uid;
  return sessionRef;
}

function stopSessionWatcher() {
  if (typeof sessionUnsubscribe === 'function') {
    sessionUnsubscribe();
    sessionUnsubscribe = null;
  }
}

function startSessionWatcher(uid) {
  stopSessionWatcher();
  const sessionId = getOrCreateDeviceSessionId();
  const sessionRef = doc(db, COLLECTIONS.STAFF, uid, 'sessions', sessionId);
  let seenOnce = false;

  sessionUnsubscribe = onSnapshot(
    sessionRef,
    (snap) => {
      if (snap.exists()) {
        seenOnce = true;
        const data = snap.data() || {};
        if (data.revoked === true) {
          logoutStudio({
            reason: 'تم إنهاء جلسة هذا الجهاز عن بُعد من إدارة الاستوديو.',
          });
        }
        return;
      }

      if (seenOnce && sessionRegisteredForUid === uid) {
        logoutStudio({
          reason: 'تم تسجيل خروج هذا الجهاز من إدارة الجلسات النشطة.',
        });
      }
    },
    () => {
      // تجاهل الأخطاء العابرة للشبكة
    }
  );
}

// =============================================================================
// 5. مراقبة الإعدادات المؤسسية ووضع الطوارئ وأعلام النظام لحظياً
// =============================================================================

function stopSettingsWatchers() {
  for (const unsub of settingsUnsubscribers) {
    try {
      if (typeof unsub === 'function') unsub();
    } catch {
      // تجاهل
    }
  }
  settingsUnsubscribers = [];
}

function startSettingsWatchers() {
  if (settingsUnsubscribers.length > 0) return;

  const watchedDocs = [
    {
      docId: SYSTEM_SETTING_DOCS.BRANDING,
      apply: (data) => updateSystemSettings({ branding: data }),
    },
    {
      docId: SYSTEM_SETTING_DOCS.SECTIONS,
      apply: (data) => {
        const patch = {};
        if (Array.isArray(data.sections) && data.sections.length > 0) {
          patch.sections = data.sections;
        }
        if (Array.isArray(data.suggestedSources) && data.suggestedSources.length > 0) {
          patch.suggestedSources = data.suggestedSources;
        }
        if (Object.keys(patch).length > 0) {
          updateSystemSettings(patch);
        }
      },
    },
    {
      docId: SYSTEM_SETTING_DOCS.EMERGENCY,
      apply: (data) => updateSystemSettings({ emergency: data }),
    },
    {
      docId: SYSTEM_SETTING_DOCS.DOMAINS,
      apply: (data) => updateSystemSettings({ domains: data }),
    },
    {
      docId: SYSTEM_SETTING_DOCS.FONTS,
      apply: (data) => {
        if (Array.isArray(data.items)) {
          updateSystemSettings({ fonts: data.items });
        }
      },
    },
  ];

  for (const item of watchedDocs) {
    const ref = doc(db, COLLECTIONS.SYSTEM_SETTINGS, item.docId);
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          item.apply(snap.data() || {});
        }
      },
      () => {
        // تجاهل خطأ القراءة غير الحرج
      }
    );
    settingsUnsubscribers.push(unsub);
  }

  const flagsRef = rtdbRef(rtdb, RTDB_PATHS.SYSTEM_FLAGS);
  const unsubFlags = rtdbOnValue(
    flagsRef,
    (snapshot) => {
      const val = snapshot.val();
      if (val && typeof val === 'object') {
        updateSystemSettings({
          systemFlags: {
            secretChatEnabled: val.secretChatEnabled === true,
            maintenanceMode: val.maintenanceMode === true,
          },
        });
      }
    },
    () => {
      // تجاهل
    }
  );
  settingsUnsubscribers.push(unsubFlags);
}

// =============================================================================
// 6. مراقبة وثيقة عضو الكادر بصمت في الخلفية وتطبيق الحوكمة اللحظية
// =============================================================================

function stopStaffWatcher() {
  if (typeof staffUnsubscribe === 'function') {
    staffUnsubscribe();
    staffUnsubscribe = null;
  }
}

function stopAllUserWatchers() {
  stopStaffWatcher();
  stopSessionWatcher();
  stopSettingsWatchers();
  sessionRegisteredForUid = '';
}

function watchStaffProfile(fbUser, resolveFirstCheck) {
  stopStaffWatcher();
  const rootAccount = isRootEmail(fbUser.email);
  const staffRef = doc(db, COLLECTIONS.STAFF, fbUser.uid);
  let resolvedInitial = false;
  let lastLoginRecorded = false;
  let inviteClaimAttempted = false;
  let claimingInvite = false;

  const finishInitial = () => {
    if (!resolvedInitial) {
      resolvedInitial = true;
      resolveFirstCheck();
    }
  };

  staffUnsubscribe = onSnapshot(
    staffRef,
    async (snap) => {
      const serializedUser = serializeFirebaseUser(fbUser);

      if (!snap.exists()) {
        if (rootAccount) {
          try {
            const created = await ensureRootFounderBootstrapped(fbUser);
            const staffObj = { ...created, uid: fbUser.uid };
            updateSection('auth', {
              status: 'authenticated',
              user: serializedUser,
              staff: staffObj,
              errorMessage: '',
            });
            writeTrustedSessionCache(serializedUser, staffObj);
            registerCurrentDeviceSession(fbUser.uid).catch(() => {});
            startSessionWatcher(fbUser.uid);
            startSettingsWatchers();
          } catch (err) {
            clearTrustedSessionCache();
            updateSection('auth', {
              status: 'error',
              user: serializedUser,
              staff: null,
              errorMessage: mapAuthErrorToArabic(err),
            });
          }
          finishInitial();
          return;
        }

        // محاولة التفعيل التلقائي من دعوة البريد الإلكتروني المعلّقة (`inv_<email>`)
        if (claimingInvite) {
          return;
        }

        if (!inviteClaimAttempted) {
          inviteClaimAttempted = true;
          claimingInvite = true;
          try {
            const activated = await tryActivatePendingStaffInvite(fbUser);
            claimingInvite = false;
            if (activated) {
              // سيستقبل onSnapshot الوثيقة المفعّلة فوراً ويكمل الدخول تلقائياً
              return;
            }
          } catch (err) {
            claimingInvite = false;
            clearTrustedSessionCache();
            stopSessionWatcher();
            stopSettingsWatchers();
            updateSection('auth', {
              status: 'error',
              user: serializedUser,
              staff: null,
              errorMessage: `تعذّر تفعيل دعوة انضمامك تلقائياً: ${mapAuthErrorToArabic(err)}`,
            });
            finishInitial();
            return;
          }
        }

        clearTrustedSessionCache();
        stopSessionWatcher();
        stopSettingsWatchers();
        updateSection('auth', {
          status: 'unauthorized',
          user: serializedUser,
          staff: null,
          errorMessage:
            'هذا البريد الإلكتروني غير مسجل ضمن كادر استوديو حجرية برس. تواصل مع إدارة التحرير لإرسال دعوة انضمام لك.',
        });
        finishInitial();
        return;
      }

      const data = snap.data() || {};
      const staffProfile = {
        ...data,
        uid: fbUser.uid,
        email: (data.email || fbUser.email || '').trim().toLowerCase(),
        role: rootAccount ? ROLES.DEVELOPER : data.role || ROLES.CORRESPONDENT,
        status: rootAccount ? STAFF_STATUSES.ACTIVE : data.status || STAFF_STATUSES.FROZEN,
        permissions: rootAccount
          ? buildDefaultPermissionsForRole(ROLES.DEVELOPER)
          : {
              ...buildDefaultPermissionsForRole(data.role || ROLES.CORRESPONDENT),
              ...(data.permissions && typeof data.permissions === 'object'
                ? data.permissions
                : {}),
            },
      };

      // فحص التجميد اللحظي (طرد فوري ومسح بطاقة الثقة)
      if (!rootAccount && staffProfile.status !== STAFF_STATUSES.ACTIVE) {
        clearTrustedSessionCache();
        stopSessionWatcher();
        stopSettingsWatchers();
        const wasAuthenticated = getState().auth.status === 'authenticated';
        updateSection('auth', {
          status: 'frozen',
          user: serializedUser,
          staff: staffProfile,
          errorMessage:
            'تم تجميد حسابك مؤقتاً من إدارة استوديو حجرية برس. راجع مدير التحرير أو مطور المنصة.',
        });
        if (wasAuthenticated) {
          showToast('تم تجميد حسابك وإغلاق الجلسة فوراً.', { type: 'error', duration: 6000 });
        }
        finishInitial();
        return;
      }

      updateSection('auth', {
        status: 'authenticated',
        user: serializedUser,
        staff: staffProfile,
        errorMessage: '',
      });
      writeTrustedSessionCache(serializedUser, staffProfile);

      if (!lastLoginRecorded) {
        lastLoginRecorded = true;
        updateDoc(staffRef, {
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});

        registerCurrentDeviceSession(fbUser.uid).catch(() => {});
        startSessionWatcher(fbUser.uid);
        startSettingsWatchers();
      }

      finishInitial();
    },
    (err) => {
      // في حال انقطاع الشبكة المؤقت مع وجود جلسة موثوقة مفعّلة، لا نطرد الصحفي من شاشته
      if (getState().auth.status === 'authenticated' && hasTrustedSessionCache()) {
        finishInitial();
        return;
      }

      updateSection('auth', {
        status: 'error',
        user: serializeFirebaseUser(fbUser),
        staff: null,
        errorMessage: `تعذّر التحقق من ملف الكادر: ${err?.message || 'خطأ صلاحيات'}`,
      });
      finishInitial();
    }
  );
}

// =============================================================================
// 7. الواجهة البرمجية العامة لوحدة المصادقة (فتح فوري + تحقق صامت)
// =============================================================================

/**
 * تهيئة منظومة المصادقة:
 * - إن وُجدت جلسة موثوقة محفوظة على الجهاز: تفتح الواجهة فوراً وتتحقق بصمت في الخلفية.
 * - إن لم توجد جلسة موثوقة: تنتظر فحص Firebase لإظهار شاشة الدخول.
 */
export async function initAuthSystem() {
  if (initialized) {
    return getState().auth;
  }
  initialized = true;

  // 1) الإقلاع الفوري من الجلسة الموثوقة المحفوظة على الهاتف (بدون انتظار شبكي)
  const trusted = readTrustedSessionCache();
  const openedInstantly = Boolean(trusted && !isRedirectPending());

  if (openedInstantly) {
    updateSection('auth', {
      status: 'authenticated',
      user: trusted.user,
      staff: trusted.staff,
      errorMessage: '',
    });
    startSettingsWatchers();
  }

  // ضبط ثبات الجلسة في الخلفية دون تعطيل الإقلاع الفوري
  const persistencePromise = ensureAuthPersistence().catch(() => {});

  // لا ننتظر getRedirectResult إلا إذا كان المستخدم عائداً فعلياً من تسجيل دخول مباشر
  if (isRedirectPending()) {
    markRedirectPending(false);
    await persistencePromise;
    try {
      await getRedirectResult(auth);
    } catch (err) {
      const msg = mapAuthErrorToArabic(err);
      updateSection('auth', { errorMessage: msg });
      showToast(msg, { type: 'error', duration: 6500 });
    }
  } else if (!openedInstantly) {
    await persistencePromise;
  }

  return new Promise((resolve) => {
    let firstSettled = false;
    const settleOnce = () => {
      if (firstSettled) return;
      firstSettled = true;
      resolve(getState().auth);
    };

    // إذا فتحنا فورياً من الذاكرة الموثوقة، نُعيد التحكم للموجّه فوراً ليظهر التطبيق بلا تأخير
    if (openedInstantly) {
      settleOnce();
    }

    authUnsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        clearTrustedSessionCache();
        stopAllUserWatchers();
        resetAuthState('unauthenticated', '');
        settleOnce();
        return;
      }

      const currentAuth = getState().auth;
      const alreadyMatchingTrusted =
        currentAuth.status === 'authenticated' && currentAuth.user?.uid === fbUser.uid;

      // لا نعرض حالة loading إطلاقاً إذا كانت الواجهة مفتوحة بالفعل لنفس الحساب الموثوق
      if (!alreadyMatchingTrusted) {
        updateSection('auth', {
          status: 'loading',
          user: serializeFirebaseUser(fbUser),
          errorMessage: '',
        });
      }

      if (isRootEmail(fbUser.email)) {
        ensureRootFounderBootstrapped(fbUser).catch(() => {});
      }

      watchStaffProfile(fbUser, settleOnce);
    });
  });
}

/**
 * تسجيل الدخول بحساب Google عبر Popup مع التحوّل الذكي إلى Redirect في الهواتف عند الحظر.
 */
export async function loginWithGoogle({ preferRedirect = false } = {}) {
  await ensureAuthPersistence();
  updateSection('auth', { errorMessage: '' });

  if (preferRedirect) {
    markRedirectPending(true);
    await signInWithRedirect(auth, googleProvider);
    return { redirected: true };
  }

  try {
    const result = await signInWithPopup(auth, googleProvider);
    return { redirected: false, user: serializeFirebaseUser(result.user) };
  } catch (err) {
    const fallbackCodes = new Set([
      'auth/popup-blocked',
      'auth/operation-not-supported-in-this-environment',
      'auth/web-storage-unsupported',
    ]);

    if (fallbackCodes.has(err?.code)) {
      showToast('جارٍ التحويل لوضع تسجيل الدخول المباشر المتوافق مع متصفح الهاتف...', {
        type: 'info',
        duration: 3500,
      });
      markRedirectPending(true);
      await signInWithRedirect(auth, googleProvider);
      return { redirected: true };
    }

    const message = mapAuthErrorToArabic(err);
    updateSection('auth', { errorMessage: message });
    throw new Error(message);
  }
}

/**
 * تسجيل الخروج النظيف وتنظيف بطاقة الجلسة الموثوقة والمستمعين.
 */
export async function logoutStudio({ reason = '', silent = false } = {}) {
  const currentUid = auth.currentUser?.uid || getState().auth.user?.uid || '';
  const sessionId = getOrCreateDeviceSessionId();

  clearTrustedSessionCache();
  markRedirectPending(false);
  stopAllUserWatchers();

  if (currentUid && sessionId) {
    const sessionRef = doc(db, COLLECTIONS.STAFF, currentUid, 'sessions', sessionId);
    await deleteDoc(sessionRef).catch(() => {});
  }

  try {
    await signOut(auth);
  } catch {
    // تنظيف الحالة محلياً حتى لو تعذّر الاتصال
  }

  resetAuthState('unauthenticated', reason || '');

  if (!silent) {
    if (reason) {
      showToast(reason, { type: 'warning', duration: 6000 });
    } else {
      showToast('تم تسجيل الخروج من استوديو حجرية برس بنجاح.', { type: 'info' });
    }
  }
}

export function disposeAuthSystem() {
  stopAllUserWatchers();
  if (typeof authUnsubscribe === 'function') {
    authUnsubscribe();
    authUnsubscribe = null;
  }
  initialized = false;
}

// === END OF js/core/auth.js ===
