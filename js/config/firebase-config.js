// =============================================================================
// تهيئة Firebase الموحّدة (إصدار 10.12.2) — استوديو حجرية برس (مشروع rawi-01)
// بوابة استيراد مركزية لـ Auth و Firestore و RTDB لضمان تطابق الإصدار عبر كل الوحدات
// =============================================================================

import {
  getApp,
  getApps,
  initializeApp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';

import {
  GoogleAuthProvider,
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  onIdTokenChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

import {
  Timestamp,
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  increment,
  initializeFirestore,
  limit,
  memoryLocalCache,
  onSnapshot,
  orderBy,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

import {
  equalTo as rtdbEqualTo,
  get as rtdbGet,
  getDatabase,
  limitToLast as rtdbLimitToLast,
  off as rtdbOff,
  onChildAdded as rtdbOnChildAdded,
  onChildChanged as rtdbOnChildChanged,
  onChildRemoved as rtdbOnChildRemoved,
  onDisconnect as rtdbOnDisconnect,
  onValue as rtdbOnValue,
  orderByChild as rtdbOrderByChild,
  push as rtdbPush,
  query as rtdbQuery,
  ref as rtdbRef,
  remove as rtdbRemove,
  serverTimestamp as rtdbServerTimestamp,
  set as rtdbSet,
  update as rtdbUpdate,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

import { FIREBASE_SDK_VERSION } from './constants.js';

// -----------------------------------------------------------------------------
// 1. إعدادات مشروع Firebase المعتمدة (rawi-01)
// -----------------------------------------------------------------------------
export const FIREBASE_CONFIG = Object.freeze({
  apiKey: 'AIzaSyAd4Df_Fpp2GlGkRPyvmKuFW68LbL_a4yU',
  authDomain: 'rawi-01.firebaseapp.com',
  databaseURL: 'https://rawi-01-default-rtdb.firebaseio.com',
  projectId: 'rawi-01',
  storageBucket: 'rawi-01.firebasestorage.app',
  messagingSenderId: '91203142966',
  appId: '1:91203142966:web:a44f7c06c98529a57a9f97',
  measurementId: 'G-2VNWNSZLBJ',
});

// -----------------------------------------------------------------------------
// 2. تهيئة التطبيق والخدمات الأساسية بأمان دون تكرار
// -----------------------------------------------------------------------------
export const app = getApps().length > 0 ? getApp() : initializeApp(FIREBASE_CONFIG);

export const auth = getAuth(app);
auth.languageCode = 'ar';

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

let firestorePersistenceMode = 'default';

function initSafeFirestore(firebaseApp) {
  try {
    firestorePersistenceMode = 'persistent-multi-tab';
    return initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
      experimentalAutoDetectLongPolling: true,
    });
  } catch (err) {
    // في حال التصفح الخفي أو قيود IndexedDB على بعض متصفحات الهواتف
    try {
      firestorePersistenceMode = 'memory-fallback';
      return initializeFirestore(firebaseApp, {
        localCache: memoryLocalCache(),
        experimentalAutoDetectLongPolling: true,
      });
    } catch {
      firestorePersistenceMode = 'existing-instance';
      return getFirestore(firebaseApp);
    }
  }
}

export const db = initSafeFirestore(app);
export const rtdb = getDatabase(app, FIREBASE_CONFIG.databaseURL);

// -----------------------------------------------------------------------------
// 3. دوال مساعدة لإدارة استمرارية الجلسة ورموز ID Token
// -----------------------------------------------------------------------------
let persistenceInitialized = false;

/**
 * ضمان حفظ جلسة تسجيل الدخول محلياً على متصفح الهاتف والكمبيوتر.
 */
export async function ensureAuthPersistence() {
  if (persistenceInitialized) return true;
  persistenceInitialized = true;
  try {
    await setPersistence(auth, browserLocalPersistence);
    return true;
  } catch {
    return false;
  }
}

/**
 * جلب رمز Firebase ID Token الصالح لإرساله في ترويسة Authorization إلى الجسر السحابي.
 */
export async function getFreshIdToken(forceRefresh = false) {
  const currentUser = auth.currentUser;
  if (!currentUser) return null;
  try {
    return await currentUser.getIdToken(Boolean(forceRefresh));
  } catch {
    return null;
  }
}

/**
 * ملخص تشخيصي آمن لحالة Firebase يُعرض في الفاحص الجراحي (?diag=1).
 */
export function getFirebaseDiagnosticsInfo() {
  return {
    sdkVersion: FIREBASE_SDK_VERSION,
    projectId: FIREBASE_CONFIG.projectId,
    authDomain: FIREBASE_CONFIG.authDomain,
    databaseURL: FIREBASE_CONFIG.databaseURL,
    firestorePersistenceMode,
    signedInUid: auth.currentUser?.uid || null,
    signedInEmail: auth.currentUser?.email || null,
  };
}

// -----------------------------------------------------------------------------
// 4. إعادة تصدير دوال Auth و Firestore و RTDB بشكل موحّد ومنظّم
// -----------------------------------------------------------------------------
export {
  // Auth
  GoogleAuthProvider,
  browserLocalPersistence,
  getRedirectResult,
  onAuthStateChanged,
  onIdTokenChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  // Firestore
  Timestamp,
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  // Realtime Database (مسمّاة ببادئة rtdb منعاً لأي تعارض مع دوال Firestore)
  rtdbEqualTo,
  rtdbGet,
  rtdbLimitToLast,
  rtdbOff,
  rtdbOnChildAdded,
  rtdbOnChildChanged,
  rtdbOnChildRemoved,
  rtdbOnDisconnect,
  rtdbOnValue,
  rtdbOrderByChild,
  rtdbPush,
  rtdbQuery,
  rtdbRef,
  rtdbRemove,
  rtdbServerTimestamp,
  rtdbSet,
  rtdbUpdate,
};

// === END OF js/config/firebase-config.js ===
