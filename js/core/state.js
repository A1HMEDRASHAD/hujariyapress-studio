// =============================================================================
// الحالة المركزية التفاعلية ومحرك الحوكمة — استوديو حجرية برس (Hujariya Press)
// يدير الجلسة، الصلاحيات الـ 14، وضع معاينة الصحفي، الطوارئ، وحارس المسودات
// =============================================================================

import {
  DEFAULT_SECTIONS,
  DEFAULT_SUGGESTED_SOURCES,
  EMERGENCY_THEMES,
  LOGO_MODES,
  ORG_INFO,
  ROLES,
  STAFF_STATUSES,
  STORAGE_KEYS,
  buildDefaultPermissionsForRole,
} from '../config/constants.js';

const listeners = new Set();

/**
 * قراءة قيمة من التخزين المحلي بأمان دون تعطل في أوضاع التصفح المقيدة.
 */
function safeLocalGet(key, fallback = null) {
  try {
    const val = window.localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

/**
 * كتابة قيمة في التخزين المحلي بأمان.
 */
function safeLocalSet(key, value) {
  try {
    if (value === null || value === undefined) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, String(value));
    }
  } catch {
    // تجاهل أخطاء الحصة أو التصفح الخاص
  }
}

/**
 * توليد أو استعادة معرّف مستقر لجلسة هذا الجهاز (لإدارة الجلسات النشطة والطرد عن بُعد).
 */
export function getOrCreateDeviceSessionId() {
  const existing = safeLocalGet(STORAGE_KEYS.SESSION_ID, '');
  if (existing && /^[a-zA-Z0-9_-]{12,64}$/.test(existing)) {
    return existing;
  }

  let randomPart = '';
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(12);
    window.crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i += 1) {
      randomPart += bytes[i].toString(16).padStart(2, '0');
    }
  } else {
    randomPart = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }

  const sessionId = `sess_${randomPart}`;
  safeLocalSet(STORAGE_KEYS.SESSION_ID, sessionId);
  return sessionId;
}

/**
 * استعادة حالة «وضع معاينة الصحفي» المحفوظة للمطور.
 */
function loadInitialPreviewMode() {
  return safeLocalGet(STORAGE_KEYS.PREVIEW_AS_JOURNALIST, '0') === '1';
}

/**
 * بناء الحالة الابتدائية النظيفة للاستوديو.
 */
function createInitialState() {
  return {
    boot: {
      status: 'booting', // booting | ready | error
      startedAt: window.__HP_BOOT_STARTED_AT__ || Date.now(),
      online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
      swRegistered: false,
      swVersion: null,
    },

    auth: {
      status: 'loading', // loading | unauthenticated | unauthorized | frozen | authenticated | error
      user: null, // كائن Firebase User المبسط
      staff: null, // وثيقة عضو الكادر من Firestore
      errorMessage: '',
    },

    session: {
      sessionId: getOrCreateDeviceSessionId(),
      onlineStaffCount: 0,
      activeDevicesCount: 0,
      locked: false,
    },

    ui: {
      currentRoute: 'dashboard',
      routeParams: {},
      headerTitle: ORG_INFO.studioName,
      previewAsJournalist: loadInitialPreviewMode(),
      hasUnsavedChanges: false,
      unsavedGuardMessage: 'لديك تعديلات غير محفوظة في الدفتر. هل تريد المغادرة وتجاهلها؟',
      unreadAlertsCount: 0,
      unreadChatCount: 0,
      pendingReviewCount: 0,
      activeLiveCount: 0,
    },

    settings: {
      branding: {
        studioName: ORG_INFO.studioName,
        platformName: ORG_INFO.platformName,
        logoMode: LOGO_MODES.SQUARE_WITH_NAME,
        squareLogoUrl: './assets/icons/studio-icon.svg',
        horizontalLogoUrl: '',
        tagline: ORG_INFO.parentOrg,
      },
      sections: DEFAULT_SECTIONS.map((s) => ({
        ...s,
        subcategories: [...s.subcategories],
      })),
      suggestedSources: [...DEFAULT_SUGGESTED_SOURCES],
      fonts: [],
      domains: {
        publicOrigin: ORG_INFO.publicOrigin,
        studioOrigin: window.location.origin,
        allowedOrigins: [],
      },
      systemFlags: {
        secretChatEnabled: false, // المراسلات السرية مغلقة افتراضياً
        maintenanceMode: false,
      },
      emergency: {
        active: false,
        themeId: 'crimson',
        title: 'حالة طوارئ تحريرية',
        message: '',
        activatedAt: null,
        activatedBy: '',
      },
    },

    bridge: {
      health: null,
      vapidPublicKey: '',
    },

    // سياقات الربط العابر بين الشاشات (مثل: تغطية حية -> الدفتر، خبر -> مونتاج الصور)
    handoff: {
      notebook: null,
      designer: null,
    },
  };
}

let state = createInitialState();

/**
 * قراءة لقطة الحالة الحالية.
 */
export function getState() {
  return state;
}

/**
 * إبلاغ المشتركين بالتحديثات مع عزل أي خطأ داخل مستمع واحد.
 */
function notifyListeners(prevState, nextState, changedKeys) {
  for (const entry of listeners) {
    try {
      if (entry.selector) {
        const prevSlice = entry.selector(prevState);
        const nextSlice = entry.selector(nextState);
        if (Object.is(prevSlice, nextSlice)) continue;
      }
      entry.callback(nextState, prevState, changedKeys);
    } catch (err) {
      if (typeof window.__HP_BOOT_RECORD__ === 'function') {
        window.__HP_BOOT_RECORD__('error', 'خطأ داخل مستمع الحالة', err?.message || '');
      }
    }
  }
}

/**
 * تحديث جذر الحالة بدالة أو كائن جزئي.
 */
export function setState(updater) {
  const prevState = state;
  const patch = typeof updater === 'function' ? updater(prevState) : updater;
  if (!patch || typeof patch !== 'object') return state;

  const changedKeys = Object.keys(patch);
  if (changedKeys.length === 0) return state;

  state = {
    ...prevState,
    ...patch,
  };

  notifyListeners(prevState, state, changedKeys);
  return state;
}

/**
 * تحديث قسم محدد داخل الحالة (مثل auth أو ui أو settings أو boot).
 */
export function updateSection(sectionKey, partial) {
  if (!sectionKey || !(sectionKey in state)) return state;
  const currentSection = state[sectionKey];
  const patch = typeof partial === 'function' ? partial(currentSection, state) : partial;
  if (!patch || typeof patch !== 'object') return state;

  return setState({
    [sectionKey]: {
      ...currentSection,
      ...patch,
    },
  });
}

/**
 * الاشتراك في تغييرات الحالة مع محدد اختياري (selector) لتقليل إعادة الرسم.
 */
export function subscribeState(callback, selector = null) {
  if (typeof callback !== 'function') {
    return () => {};
  }
  const entry = { callback, selector: typeof selector === 'function' ? selector : null };
  listeners.add(entry);
  return () => {
    listeners.delete(entry);
  };
}

// =============================================================================
// دوال الحوكمة والتحقق من الأدوار والصلاحيات الـ 14
// =============================================================================

/**
 * هل المستخدم الحالي هو المؤسس الجذري (rawialshamal@gmail.com)؟
 */
export function isRootUser(targetState = state) {
  const email = (
    targetState?.auth?.user?.email ||
    targetState?.auth?.staff?.email ||
    ''
  )
    .trim()
    .toLowerCase();
  return email === ORG_INFO.rootAdminEmail.toLowerCase();
}

/**
 * هل الحساب الفعلي مطور منصة (بغض النظر عن وضع معاينة الصحفي)؟
 */
export function isActualDeveloper(targetState = state) {
  if (isRootUser(targetState)) return true;
  const staff = targetState?.auth?.staff;
  return Boolean(
    staff &&
      staff.status === STAFF_STATUSES.ACTIVE &&
      staff.role === ROLES.DEVELOPER
  );
}

/**
 * هل وضع «معاينة الصحفي» مفعّل حالياً لحساب المطور؟
 */
export function isJournalistPreviewActive(targetState = state) {
  return isActualDeveloper(targetState) && targetState?.ui?.previewAsJournalist === true;
}

/**
 * الدور الفعّال في الواجهة (يعكس وضع معاينة الصحفي عند تفعيله للمطور).
 */
export function getEffectiveRole(targetState = state) {
  if (isJournalistPreviewActive(targetState)) {
    return ROLES.EDITOR;
  }
  if (isRootUser(targetState)) {
    return ROLES.DEVELOPER;
  }
  return targetState?.auth?.staff?.role || 'none';
}

/**
 * هل العضو مصادق عليه ونشط؟
 */
export function isActiveStaff(targetState = state) {
  if (targetState?.auth?.status !== 'authenticated') return false;
  if (isRootUser(targetState)) return true;
  return targetState?.auth?.staff?.status === STAFF_STATUSES.ACTIVE;
}

/**
 * هل يتمتع العضو بصلاحيات مطور المنصة في الواجهة الحالية؟
 */
export function isDeveloper(targetState = state) {
  if (isJournalistPreviewActive(targetState)) return false;
  return isActualDeveloper(targetState);
}

/**
 * هل العضو مدير تحرير نشط؟
 */
export function isManagingEditor(targetState = state) {
  if (!isActiveStaff(targetState)) return false;
  return getEffectiveRole(targetState) === ROLES.MANAGING_EDITOR;
}

/**
 * هل العضو من الإدارة العليا (مطور أو مدير تحرير)؟
 */
export function isAdmin(targetState = state) {
  return isDeveloper(targetState) || isManagingEditor(targetState);
}

/**
 * التحقق من امتلاك صلاحية فردية من المصفوفة الـ 14.
 */
export function hasPermission(permKey, targetState = state) {
  if (!permKey || !isActiveStaff(targetState)) return false;

  if (isJournalistPreviewActive(targetState)) {
    const editorDefaults = buildDefaultPermissionsForRole(ROLES.EDITOR);
    return editorDefaults[permKey] === true;
  }

  if (isDeveloper(targetState)) return true;

  const perms = targetState?.auth?.staff?.permissions;
  return Boolean(perms && perms[permKey] === true);
}

/**
 * هل يخضع العضو لوضع «تحت المراجعة الإلزامية» (forceReview)؟
 */
export function isForceReviewActive(targetState = state) {
  if (!isActiveStaff(targetState)) return true;
  if (isDeveloper(targetState)) return false;
  if (isJournalistPreviewActive(targetState)) return false;
  return targetState?.auth?.staff?.forceReview === true;
}

/**
 * هل يملك العضو كسر العزل الصامت والاطلاع على منشورات الآخرين؟
 */
export function canViewAllPosts(targetState = state) {
  return (
    isAdmin(targetState) ||
    hasPermission('canViewAllPosts', targetState) ||
    hasPermission('canReview', targetState)
  );
}

/**
 * هل المراسلات السرية متاحة للعضو؟
 * تتطلب تفعيل Feature Flag العام (secretChatEnabled) + صلاحية العضو الفردية.
 */
export function canUseSecretChat(targetState = state) {
  if (!isActiveStaff(targetState)) return false;
  const flagEnabled = targetState?.settings?.systemFlags?.secretChatEnabled === true;
  if (!flagEnabled) return false;
  return isDeveloper(targetState) || hasPermission('canUseSecretChat', targetState);
}

/**
 * تبديل وضع «معاينة الصحفي» (محصور بالمطور الفعلي فقط).
 */
export function setPreviewAsJournalist(enabled) {
  if (!isActualDeveloper(state)) return false;
  const nextValue = Boolean(enabled);
  safeLocalSet(STORAGE_KEYS.PREVIEW_AS_JOURNALIST, nextValue ? '1' : '0');
  updateSection('ui', { previewAsJournalist: nextValue });
  return nextValue;
}

// =============================================================================
// حارس المسودات غير المحفوظة (قبل مغادرة الدفتر أو إغلاق الصفحة)
// =============================================================================

export function markUnsavedChanges(
  isDirty,
  message = 'لديك تعديلات غير محفوظة في الدفتر. هل تريد المغادرة وتجاهلها؟'
) {
  updateSection('ui', {
    hasUnsavedChanges: Boolean(isDirty),
    unsavedGuardMessage: message,
  });
}

export function hasUnsavedChanges() {
  return state.ui.hasUnsavedChanges === true;
}

export function getUnsavedGuardMessage() {
  return state.ui.unsavedGuardMessage;
}

// حماية إضافية عند محاولة إغلاق تبويب المتصفح ووجود مسودة غير محفوظة
window.addEventListener('beforeunload', (event) => {
  if (!state.ui.hasUnsavedChanges) return;
  event.preventDefault();
  event.returnValue = '';
});

// =============================================================================
// تطبيق وضع الطوارئ المؤسسي على DOM (معزول على GPU دون اهتزاز)
// =============================================================================

export function applyEmergencyToDom(emergencyState) {
  const isActive = Boolean(emergencyState && emergencyState.active === true);
  const theme =
    EMERGENCY_THEMES[emergencyState?.themeId] || EMERGENCY_THEMES.crimson;

  document.body.dataset.emergency = isActive ? 'on' : 'off';
  document.documentElement.style.setProperty('--hp-emergency-accent', theme.accent);
  document.documentElement.style.setProperty('--hp-emergency-glow', theme.glow);
  document.documentElement.style.setProperty('--hp-emergency-bar-bg', theme.barBg);
}

/**
 * تحديث إعدادات النظام ودمجها بأمان مع تطبيق وضع الطوارئ فوراً.
 */
export function updateSystemSettings(partialSettings) {
  if (!partialSettings || typeof partialSettings !== 'object') return state;

  const nextSettings = {
    ...state.settings,
    ...partialSettings,
    branding: {
      ...state.settings.branding,
      ...(partialSettings.branding || {}),
    },
    domains: {
      ...state.settings.domains,
      ...(partialSettings.domains || {}),
    },
    systemFlags: {
      ...state.settings.systemFlags,
      ...(partialSettings.systemFlags || {}),
    },
    emergency: {
      ...state.settings.emergency,
      ...(partialSettings.emergency || {}),
    },
  };

  setState({ settings: nextSettings });
  applyEmergencyToDom(nextSettings.emergency);
  return state;
}

// =============================================================================
// سياقات التسليم بين الوحدات (مثل إرسال خبر أو دليل إلى الدفتر أو مونتاج الصور)
// =============================================================================

export function setModuleHandoff(target, payload) {
  if (target !== 'notebook' && target !== 'designer') return;
  updateSection('handoff', { [target]: payload || null });
}

export function consumeModuleHandoff(target) {
  if (target !== 'notebook' && target !== 'designer') return null;
  const payload = state.handoff[target] || null;
  if (payload !== null) {
    updateSection('handoff', { [target]: null });
  }
  return payload;
}

// =============================================================================
// إعادة ضبط الحالة عند تسجيل الخروج
// =============================================================================

export function resetAuthState(status = 'unauthenticated', errorMessage = '') {
  updateSection('auth', {
    status,
    user: null,
    staff: null,
    errorMessage,
  });
  updateSection('ui', {
    hasUnsavedChanges: false,
    unreadAlertsCount: 0,
    unreadChatCount: 0,
    pendingReviewCount: 0,
  });
  updateSection('session', {
    locked: false,
    activeDevicesCount: 0,
  });
}

// مزامنة حالة الاتصال بالإنترنت تلقائياً داخل الحالة المركزية
window.addEventListener('online', () => {
  updateSection('boot', { online: true });
});

window.addEventListener('offline', () => {
  updateSection('boot', { online: false });
});

// === END OF js/core/state.js ===
