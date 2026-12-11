// =============================================================================
// وحدة المصادقة وحوكمة الجلسة — استوديو حجرية برس (Hujariya Press)
// الدخول عبر Google (Popup + Redirect للهواتف)، التهيئة الجذرية، ومراقبة التجميد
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

// =============================================================================
// 1. أدوات مساعدة للمصادقة والمعرّفات والأجهزة
// =============================================================================

/**
 * التحقق مما إذا كان البريد الإلكتروني يعود للمؤسس الجذري.
 */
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

/**
 * توليد معرّف كادر مؤسسي مختصر للعرض في بطاقة المعرّفات.
 */
function buildStaffCode(uid) {
  const clean = String(uid || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 8)
    .toUpperCase();
  return `STF-${clean || 'ROOT'}`;
}

/**
 * استخلاص وصف واضح لجهاز الجلسة الحالية (لإدارة الجلسات النشطة في المرحلة 7).
 */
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

/**
 * تبسيط كائن Firebase User لتخزينه بأمان في الحالة المركزية.
 */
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

/**
 * ترجمة أخطاء مصادقة Firebase إلى رسائل عربية واضحة مع إرشاد عملي عند الحاجة.
 */
export function mapAuthErrorToArabic(err) {
  const code = err?.code || '';

  switch (code) {
    case 'auth/unauthorized-domain':
      return `النطاق الحالي (${window.location.hostname}) غير مضاف في قائمة Authorized Domains داخل Firebase Auth. أضفه من لوحة Firebase > Authentication > Settings > Authorized domains ثم أعد المحاولة.`;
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
// 2. مزامنة دليل الكادر في RTDB وتهيئة المؤسس الجذري عند أول دخول
// =============================================================================

/**
 * مزامنة الحقول الأمنية المختصرة لعضو الكادر في RTDB لتعمل قواعد المراسلات والجلسات بدقة.
 * (تُستدعى فقط لحساب المؤسس أو الإدارة المخوّلة بكتابة staff_directory في database.rules.json).
 */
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
 * تهيئة وثيقة المؤسس الجذري وإعدادات النظام الأولية تلقائياً عند أول تشغيل نظيف من الصفر.
 */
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

  await updateDoc(staffRef, updates).catch(() => {});

  const merged = {
    ...existing,
    ...updates,
    uid: fbUser.uid,
    email: existing.email || fbUser.email || ORG_INFO.rootAdminEmail,
    permissions: existing.permissions || rootPerms,
  };

  if (needsFix || !existing.chatId) {
    await syncStaffDirectoryToRtdb(fbUser.uid, merged);
  } else {
    // مزامنة صامتة لضمان تطابق RTDB بعد الهدم وإعادة التأسيس
    syncStaffDirectoryToRtdb(fbUser.uid, merged).catch(() => {});
  }

  seedDefaultSystemSettingsIfMissing().catch(() => {});
  return merged;
}

/**
 * إنشاء وثائق الإعدادات الأساسية النظيفة في Firestore وRTDB مرة واحدة إذا لم تكن موجودة.
 */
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

  // التأكد من ضبط علم المراسلات السرية على مغلق افتراضياً في RTDB
  await rtdbUpdate(rtdbRef(rtdb, RTDB_PATHS.SYSTEM_FLAGS), {
    initializedAt: Date.now(),
  }).catch(() => {});
}

// =============================================================================
// 3. تسجيل جلسة الجهاز ومراقبة الطرد الفوري عن بُعد والتجميد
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

      // إذا حُذفت وثيقة الجلسة بعد تسجيلها فهذا يعني طرداً فورياً من الإدارة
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
// 4. مراقبة الإعدادات المؤسسية ووضع الطوارئ وأعلام النظام لحظياً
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
  stopSettingsWatchers();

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

  // مراقبة أعلام النظام اللحظية في RTDB (مثل تفعيل/تعطيل المراسلات السرية)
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
// 5. مراقبة وثيقة عضو الكادر وتطبيق الحوكمة اللحظية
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

  const finishInitial = () => {
    if (!resolvedInitial) {
      resolvedInitial = true;
      resolveFirstCheck();
    }
  };

  staffUnsubscribe = onSnapshot(
    staffRef,
    async (snap) => {
      if (!snap.exists()) {
        if (rootAccount) {
          try {
            const created = await ensureRootFounderBootstrapped(fbUser);
            updateSection('auth', {
              status: 'authenticated',
              user: serializeFirebaseUser(fbUser),
              staff: { ...created, uid: fbUser.uid },
              errorMessage: '',
            });
            await registerCurrentDeviceSession(fbUser.uid).catch(() => {});
            startSessionWatcher(fbUser.uid);
            startSettingsWatchers();
          } catch (err) {
            updateSection('auth', {
              status: 'error',
              user: serializeFirebaseUser(fbUser),
              staff: null,
              errorMessage: mapAuthErrorToArabic(err),
            });
          }
          finishInitial();
          return;
        }

        // حساب Google غير مسجل في كادر حجرية برس
        stopSessionWatcher();
        stopSettingsWatchers();
        updateSection('auth', {
          status: 'unauthorized',
          user: serializeFirebaseUser(fbUser),
          staff: null,
          errorMessage:
            'هذا البريد الإلكتروني غير مسجل ضمن كادر استوديو حجرية برس. تواصل مع إدارة التحرير لإضافتك.',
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
        permissions:
          rootAccount
            ? buildDefaultPermissionsForRole(ROLES.DEVELOPER)
            : {
                ...buildDefaultPermissionsForRole(data.role || ROLES.CORRESPONDENT),
                ...(data.permissions && typeof data.permissions === 'object'
                  ? data.permissions
                  : {}),
              },
      };

      // فحص التجميد اللحظي (طرد فوري من الاستوديو دون انتظار تحديث الصفحة)
      if (!rootAccount && staffProfile.status !== STAFF_STATUSES.ACTIVE) {
        stopSessionWatcher();
        stopSettingsWatchers();
        const wasAuthenticated = getState().auth.status === 'authenticated';
        updateSection('auth', {
          status: 'frozen',
          user: serializeFirebaseUser(fbUser),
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
        user: serializeFirebaseUser(fbUser),
        staff: staffProfile,
        errorMessage: '',
      });

      if (!lastLoginRecorded) {
        lastLoginRecorded = true;
        // تحديث حقول الدخول الآمنة فقط (متوافقة 100% مع قواعد firestore.rules)
        updateDoc(staffRef, {
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});

        await registerCurrentDeviceSession(fbUser.uid).catch(() => {});
        startSessionWatcher(fbUser.uid);
        startSettingsWatchers();
      }

      finishInitial();
    },
    (err) => {
      updateSection('auth', {
        status: 'error',
        user: serializeFirebaseUser(fbUser),
        staff: null,
        errorMessage: `تعذّر التحقق من ملف الكادر في قاعدة البيانات: ${err?.message || 'خطأ صلاحيات'}`,
      });
      finishInitial();
    }
  );
}

// =============================================================================
// 6. الواجهة البرمجية العامة لوحدة المصادقة
// =============================================================================

/**
 * تهيئة منظومة المصادقة والانتظار حتى اكتمال أول فحص للحالة.
 */
export async function initAuthSystem() {
  if (initialized) {
    return getState().auth;
  }
  initialized = true;

  await ensureAuthPersistence();

  // معالجة نتيجة العودة من تسجيل الدخول بوضع Redirect على الهواتف
  try {
    await getRedirectResult(auth);
  } catch (err) {
    const msg = mapAuthErrorToArabic(err);
    updateSection('auth', { errorMessage: msg });
    showToast(msg, { type: 'error', duration: 6500 });
  }

  return new Promise((resolve) => {
    let firstSettled = false;
    const settleOnce = () => {
      if (firstSettled) return;
      firstSettled = true;
      resolve(getState().auth);
    };

    authUnsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        stopAllUserWatchers();
        resetAuthState('unauthenticated', '');
        settleOnce();
        return;
      }

      updateSection('auth', {
        status: 'loading',
        user: serializeFirebaseUser(fbUser),
        errorMessage: '',
      });

      if (isRootEmail(fbUser.email)) {
        try {
          await ensureRootFounderBootstrapped(fbUser);
        } catch {
          // سيتعامل watchStaffProfile مع أي حالة متبقية
        }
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
      await signInWithRedirect(auth, googleProvider);
      return { redirected: true };
    }

    const message = mapAuthErrorToArabic(err);
    updateSection('auth', { errorMessage: message });
    throw new Error(message);
  }
}

/**
 * تسجيل الخروج النظيف وتنظيف جلسة الجهاز الحالية والمستمعين.
 */
export async function logoutStudio({ reason = '', silent = false } = {}) {
  const currentUid = auth.currentUser?.uid || getState().auth.user?.uid || '';
  const sessionId = getOrCreateDeviceSessionId();

  stopAllUserWatchers();

  if (currentUid && sessionId) {
    const sessionRef = doc(db, COLLECTIONS.STAFF, currentUid, 'sessions', sessionId);
    await deleteDoc(sessionRef).catch(() => {});
  }

  try {
    await signOut(auth);
  } catch {
    // حتى لو تعذر الاتصال، ننظف الحالة محلياً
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

/**
 * إيقاف مستمع المصادقة الرئيسي (لأغراض التشخيص وإعادة التهيئة).
 */
export function disposeAuthSystem() {
  stopAllUserWatchers();
  if (typeof authUnsubscribe === 'function') {
    authUnsubscribe();
    authUnsubscribe = null;
  }
  initialized = false;
}

// === END OF js/core/auth.js ===
