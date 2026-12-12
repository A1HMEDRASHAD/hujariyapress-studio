// =============================================================================
// خدمة «المراسلات السرية» و«مركز الإشعارات وإشعارات الهاتف» — استوديو حجرية برس
// متوافقة بالكامل مع قواعد Firestore: secret_chats + messages + announcements
// + read_receipts + staff/{uid}/push_subscriptions
// محادثات فردية وجماعية + صور عبر R2 + ردود مقتبسة + عدّاد حي + Web Push VAPID
// =============================================================================

import * as constants from '../config/constants.js';
import * as fb from '../config/firebase-config.js';
import * as appState from '../core/state.js';
import { normalizeToDate } from '../core/ui.js';
import * as mediaService from './media-service.js';

const SECRET_CHATS_COLLECTION = constants.COLLECTIONS?.SECRET_CHATS || 'secret_chats';
const ANNOUNCEMENTS_COLLECTION = constants.COLLECTIONS?.ANNOUNCEMENTS || 'announcements';
const STAFF_COLLECTION = constants.COLLECTIONS?.STAFF || 'staff';
const LOCAL_READ_ALERTS_KEY = 'hp_read_announcements_v1';

// =============================================================================
// 1. ثوابت أنواع الرسائل وأولويات التعاميم والإشعارات
// =============================================================================

export const CHAT_MESSAGE_TYPES = Object.freeze({
  TEXT: 'text',
  IMAGE: 'image',
  URGENT: 'urgent',
});

export const ANNOUNCEMENT_PRIORITIES = Object.freeze({
  NORMAL: 'normal',
  IMPORTANT: 'important',
  URGENT: 'urgent',
});

export const ANNOUNCEMENT_PRIORITY_META = Object.freeze({
  normal: { label: 'تعميم تحريري', icon: 'bell', toneClass: 'is-normal' },
  important: { label: 'تنبيه هام', icon: 'alert-circle', toneClass: 'is-important' },
  urgent: { label: 'عاجل وفوري', icon: 'zap', toneClass: 'is-urgent' },
});

// =============================================================================
// 2. التحقق من الصلاحيات وبيانات المستخدم النشط
// =============================================================================

export function isSecretChatSystemEnabled(state = appState.getState()) {
  // مفعّل افتراضياً ما لم يعطّله المطور صراحة من مركز المطور
  return state.settings?.systemFlags?.secretChatEnabled !== false;
}

export function canUseSecretChat(state = appState.getState()) {
  if (!appState.isActiveStaff(state)) return false;
  if (appState.isDeveloper(state)) return true;
  if (!isSecretChatSystemEnabled(state)) return false;
  return appState.hasPermission('canUseSecretChat', state);
}

export function canManageAnnouncements(state = appState.getState()) {
  if (!appState.isActiveStaff(state)) return false;
  return (
    appState.isAdmin(state) ||
    appState.isDeveloper(state) ||
    appState.hasPermission('canManageBreaking', state)
  );
}

function getActorInfo(state = appState.getState()) {
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  return {
    uid: user.uid || staff.uid || '',
    name:
      staff.displayName ||
      user.displayName ||
      constants.ORG_INFO?.defaultAuthorName ||
      'عضو كادر',
    role: staff.role || 'correspondent',
    photoUrl: String(staff.photoUrl || '').trim(),
  };
}

// =============================================================================
// 3. المراسلات السرية (Secret Chats): التطبيع والاشتراكات اللحظية
// =============================================================================

export function normalizeSecretRoom(id, raw = {}, myUid = '') {
  const data = raw && typeof raw === 'object' ? raw : {};
  const participantUids = Array.isArray(data.participantUids)
    ? data.participantUids.map((u) => String(u || '').trim()).filter(Boolean)
    : [];
  const participantNames =
    data.participantNames && typeof data.participantNames === 'object'
      ? data.participantNames
      : {};
  const participantPhotos =
    data.participantPhotos && typeof data.participantPhotos === 'object'
      ? data.participantPhotos
      : {};
  const lastReadBy =
    data.lastReadBy && typeof data.lastReadBy === 'object' ? data.lastReadBy : {};
  const pinnedBy =
    data.pinnedBy && typeof data.pinnedBy === 'object' ? data.pinnedBy : {};
  const mutedBy =
    data.mutedBy && typeof data.mutedBy === 'object' ? data.mutedBy : {};

  const type = data.type === 'group' ? 'group' : 'direct';
  const createdAt = normalizeToDate(data.createdAt);
  const updatedAt = normalizeToDate(data.updatedAt) || createdAt;
  const lastMessageAt = normalizeToDate(data.lastMessageAt) || updatedAt;
  const lastMessageAtMs = lastMessageAt ? lastMessageAt.getTime() : 0;

  let displayTitle = String(data.title || '').trim();
  let peerUid = '';
  let peerPhoto = '';

  if (type === 'direct') {
    peerUid = participantUids.find((u) => u && u !== myUid) || participantUids[0] || '';
    if (peerUid && participantNames[peerUid]) {
      displayTitle = String(participantNames[peerUid]).trim();
    }
    if (peerUid && participantPhotos[peerUid]) {
      peerPhoto = String(participantPhotos[peerUid]).trim();
    }
    if (!displayTitle) displayTitle = 'محادثة سرية';
  } else if (!displayTitle) {
    displayTitle = 'غرفة مراسلات خاصة';
  }

  const myLastReadMs = Number(lastReadBy[myUid] || 0);
  const lastSenderUid = String(data.lastMessageSenderUid || '');
  const hasUnread =
    Boolean(myUid) &&
    Boolean(lastSenderUid) &&
    lastSenderUid !== myUid &&
    lastMessageAtMs > myLastReadMs + 1200;

  return {
    id: String(id || data.id || ''),
    type,
    title: displayTitle,
    rawTitle: String(data.title || '').trim(),
    description: String(data.description || '').trim(),
    participantUids,
    participantNames,
    participantPhotos,
    peerUid,
    peerPhoto,
    createdByUid: String(data.createdByUid || ''),
    createdByName: String(data.createdByName || ''),
    lastMessageText: String(data.lastMessageText || '').trim(),
    lastMessageType: String(data.lastMessageType || CHAT_MESSAGE_TYPES.TEXT),
    lastMessageSenderUid: lastSenderUid,
    lastMessageSenderName: String(data.lastMessageSenderName || '').trim(),
    lastMessageAt,
    lastMessageAtMs,
    hasUnread,
    isPinned: Boolean(myUid && pinnedBy[myUid]),
    isMuted: Boolean(myUid && mutedBy[myUid]),
    createdAt,
    updatedAt,
  };
}

export function normalizeSecretMessage(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  const replyTo =
    data.replyTo && typeof data.replyTo === 'object'
      ? {
          id: String(data.replyTo.id || ''),
          senderName: String(data.replyTo.senderName || '').trim(),
          text: String(data.replyTo.text || '').trim().slice(0, 120),
        }
      : null;

  return {
    id: String(id || data.id || ''),
    text: String(data.text || ''),
    type: Object.values(CHAT_MESSAGE_TYPES).includes(data.type)
      ? data.type
      : CHAT_MESSAGE_TYPES.TEXT,
    mediaUrl: String(data.mediaUrl || '').trim(),
    mediaCaption: String(data.mediaCaption || '').trim(),
    replyTo,
    senderUid: String(data.senderUid || ''),
    senderName: String(data.senderName || 'عضو كادر').trim(),
    senderRole: String(data.senderRole || ''),
    isPinned: Boolean(data.isPinned),
    isDeleted: Boolean(data.isDeleted),
    createdAt,
    createdAtMs: createdAt ? createdAt.getTime() : Date.now(),
  };
}

function sortRooms(list) {
  return [...list].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (a.hasUnread !== b.hasUnread) return a.hasUnread ? -1 : 1;
    return b.lastMessageAtMs - a.lastMessageAtMs;
  });
}

/**
 * اشتراك لحظي في غرف المراسلات السرية الخاصة بالعضو مع مزامنة عدّاد غير المقروء في الشريط السفلي.
 */
export function subscribeSecretChatRooms({ onData, onError, maxItems = 80 } = {}) {
  const state = appState.getState();
  if (!canUseSecretChat(state)) {
    if (typeof onData === 'function') onData([]);
    return () => {};
  }

  const myUid = getActorInfo(state).uid;
  const colRef = fb.collection(fb.db, SECRET_CHATS_COLLECTION);
  let activeUnsub = null;
  let closed = false;

  const attach = (q, allowFallback) => {
    if (closed) return;
    activeUnsub = fb.onSnapshot(
      q,
      (snap) => {
        if (closed) return;
        const rooms = sortRooms(
          snap.docs
            .map((d) => normalizeSecretRoom(d.id, d.data(), myUid))
            .filter((r) => r.participantUids.includes(myUid))
        );

        const unreadChatCount = rooms.filter((r) => r.hasUnread && !r.isMuted).length;
        if (appState.getState().ui?.unreadChatCount !== unreadChatCount) {
          appState.updateSection('ui', { unreadChatCount });
        }

        if (typeof onData === 'function') onData(rooms);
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

  attach(fb.query(colRef, fb.orderBy('updatedAt', 'desc'), fb.limit(maxItems)), true);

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

/**
 * اشتراك لحظي في رسائل غرفة محادثة سرية محدّدة (مرتّبة تصاعدياً من الأقدم للأحدث كواتساب).
 */
export function subscribeRoomMessages(roomId, { onData, onError, maxItems = 160 } = {}) {
  const cleanId = String(roomId || '').trim();
  if (!cleanId) return () => {};

  const subCol = fb.collection(fb.db, SECRET_CHATS_COLLECTION, cleanId, 'messages');
  let activeUnsub = null;
  let closed = false;

  const attach = (q, allowFallback) => {
    if (closed) return;
    activeUnsub = fb.onSnapshot(
      q,
      (snap) => {
        if (closed) return;
        const messages = snap.docs
          .map((d) => normalizeSecretMessage(d.id, d.data()))
          .sort((a, b) => a.createdAtMs - b.createdAtMs);
        if (typeof onData === 'function') onData(messages);
      },
      (err) => {
        if (closed) return;
        if (allowFallback) {
          attach(fb.query(subCol, fb.limit(maxItems)), false);
          return;
        }
        if (typeof onError === 'function') onError(err);
      }
    );
  };

  attach(fb.query(subCol, fb.orderBy('createdAt', 'desc'), fb.limit(maxItems)), true);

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

/**
 * جلب قائمة الزملاء النشطين لبدء محادثة سرية فردية أو إنشاء مجموعة خاصة.
 */
export async function listChatEligibleContacts() {
  const state = appState.getState();
  const myUid = getActorInfo(state).uid;
  const rootEmail = String(
    constants.ROOT_EMAIL || constants.ORG_INFO?.rootEmail || 'rawialshamal@gmail.com'
  ).toLowerCase();

  const snap = await fb.getDocs(fb.query(fb.collection(fb.db, STAFF_COLLECTION), fb.limit(150)));
  const contacts = [];

  for (const d of snap.docs) {
    const data = d.data() || {};
    const uid = d.id;
    if (uid === myUid) continue;

    const email = String(data.email || '').trim().toLowerCase();
    const isRoot = Boolean(data.isRoot) || email === rootEmail;
    const isActive = isRoot || data.status === 'active';
    if (!isActive) continue;

    const role = isRoot ? 'developer' : String(data.role || 'correspondent');
    const hasChatPerm =
      isRoot ||
      role === 'developer' ||
      Boolean(data.permissions?.canUseSecretChat);

    contacts.push({
      uid,
      displayName: String(data.displayName || email.split('@')[0] || 'عضو كادر').trim(),
      jobTitle: String(data.jobTitle || '').trim(),
      photoUrl: String(data.photoUrl || '').trim(),
      role,
      hasChatPerm,
    });
  }

  contacts.sort((a, b) => {
    if (a.hasChatPerm !== b.hasChatPerm) return a.hasChatPerm ? -1 : 1;
    return a.displayName.localeCompare(b.displayName, 'ar');
  });

  return contacts;
}

/**
 * فتح أو إنشاء محادثة فردية سرية موحّدة (بمعرّف حتمي يمنع تكرار المحادثات بين نفس الشخصين).
 */
export async function createOrOpenDirectChat(targetContact) {
  const state = appState.getState();
  if (!canUseSecretChat(state)) {
    throw new Error('لا تملك صلاحية استخدام قناة المراسلات السرية.');
  }
  const actor = getActorInfo(state);
  const peerUid = String(targetContact?.uid || '').trim();
  if (!actor.uid || !peerUid || peerUid === actor.uid) {
    throw new Error('اختر زميلاً صالحاً لبدء المحادثة.');
  }

  const pair = [actor.uid, peerUid].sort();
  const roomId = `dm_${pair[0]}_${pair[1]}`;
  const roomRef = fb.doc(fb.db, SECRET_CHATS_COLLECTION, roomId);

  const existing = await fb.getDoc(roomRef);
  if (existing.exists()) {
    return { ok: true, roomId, created: false };
  }

  if (typeof fb.setDoc !== 'function') {
    throw new Error('دالة setDoc غير متاحة لإنشاء المحادثة.');
  }

  await fb.setDoc(roomRef, {
    type: 'direct',
    title: '',
    description: '',
    participantUids: pair,
    participantNames: {
      [actor.uid]: actor.name,
      [peerUid]: String(targetContact.displayName || 'عضو كادر').trim(),
    },
    participantPhotos: {
      [actor.uid]: actor.photoUrl || '',
      [peerUid]: String(targetContact.photoUrl || '').trim(),
    },
    createdByUid: actor.uid,
    createdByName: actor.name,
    lastMessageText: '',
    lastMessageType: CHAT_MESSAGE_TYPES.TEXT,
    lastMessageSenderUid: '',
    lastMessageSenderName: '',
    lastReadBy: { [actor.uid]: Date.now() },
    pinnedBy: {},
    mutedBy: {},
    createdAt: fb.serverTimestamp(),
    updatedAt: fb.serverTimestamp(),
    lastMessageAt: fb.serverTimestamp(),
  });

  return { ok: true, roomId, created: true };
}

/**
 * إنشاء غرفة مراسلات جماعية سرية (مثل: غرفة التحقيق أو مكتب الأخبار العاجلة).
 */
export async function createGroupSecretChat({ title = '', description = '', contacts = [] } = {}) {
  const state = appState.getState();
  if (!canUseSecretChat(state)) {
    throw new Error('لا تملك صلاحية إنشاء غرفة مراسلات سرية.');
  }

  const cleanTitle = String(title || '').trim();
  if (cleanTitle.length < 2) {
    throw new Error('اكتب اسماً واضحاً للغرفة السرية (حرفين على الأقل).');
  }

  const actor = getActorInfo(state);
  const participantUids = [actor.uid];
  const participantNames = { [actor.uid]: actor.name };
  const participantPhotos = { [actor.uid]: actor.photoUrl || '' };

  for (const c of Array.isArray(contacts) ? contacts : []) {
    const uid = String(c?.uid || '').trim();
    if (!uid || participantUids.includes(uid)) continue;
    participantUids.push(uid);
    participantNames[uid] = String(c.displayName || 'عضو كادر').trim();
    participantPhotos[uid] = String(c.photoUrl || '').trim();
  }

  if (participantUids.length < 2) {
    throw new Error('اختر عضواً واحداً على الأقل للانضمام إلى الغرفة.');
  }

  const ref = await fb.addDoc(fb.collection(fb.db, SECRET_CHATS_COLLECTION), {
    type: 'group',
    title: cleanTitle.slice(0, 80),
    description: String(description || '').trim().slice(0, 220),
    participantUids,
    participantNames,
    participantPhotos,
    createdByUid: actor.uid,
    createdByName: actor.name,
    lastMessageText: `أنشأ ${actor.name} هذه الغرفة السرية`,
    lastMessageType: CHAT_MESSAGE_TYPES.TEXT,
    lastMessageSenderUid: actor.uid,
    lastMessageSenderName: actor.name,
    lastReadBy: { [actor.uid]: Date.now() },
    pinnedBy: {},
    mutedBy: {},
    createdAt: fb.serverTimestamp(),
    updatedAt: fb.serverTimestamp(),
    lastMessageAt: fb.serverTimestamp(),
  });

  return { ok: true, roomId: ref.id };
}

/**
 * ضغط ورفع صورة مرفقة في المحادثة السرية إلى Cloudflare R2.
 */
export async function uploadChatPhotoFile(file) {
  if (!(file instanceof Blob)) {
    throw new Error('ملف الصورة غير صالح.');
  }
  if (typeof mediaService.uploadCanvasImage !== 'function') {
    throw new Error('خدمة رفع الوسائط (R2) غير متاحة حالياً.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذّرت قراءة ملف الصورة.'));
      el.src = objectUrl;
    });

    const maxSide = 1400;
    const iw = img.naturalWidth || img.width || 1000;
    const ih = img.naturalHeight || img.height || 1000;
    const scale = Math.min(1, maxSide / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذّر تجهيز الصورة للرفع.');
    ctx.drawImage(img, 0, 0, w, h);

    return await mediaService.uploadCanvasImage(canvas, {
      folder: 'chat/media',
      fileName: `chat-${Date.now().toString(36)}.webp`,
      quality: 0.86,
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * إرسال رسالة نصية أو عاجلة أو صورة داخل غرفة محادثة سرية.
 */
export async function sendSecretMessage(
  roomId,
  { text = '', type = CHAT_MESSAGE_TYPES.TEXT, mediaUrl = '', mediaCaption = '', replyTo = null } = {}
) {
  const state = appState.getState();
  if (!canUseSecretChat(state)) {
    throw new Error('لا تملك صلاحية الإرسال في المراسلات السرية.');
  }

  const cleanRoomId = String(roomId || '').trim();
  const cleanText = String(text || '').trim().slice(0, 3000);
  const cleanMedia = String(mediaUrl || '').trim();
  if (!cleanRoomId) throw new Error('معرّف المحادثة غير صالح.');
  if (!cleanText && !cleanMedia) {
    throw new Error('اكتب رسالة أو أرفق صورة قبل الإرسال.');
  }

  const actor = getActorInfo(state);
  const finalType = cleanMedia
    ? CHAT_MESSAGE_TYPES.IMAGE
    : type === CHAT_MESSAGE_TYPES.URGENT
    ? CHAT_MESSAGE_TYPES.URGENT
    : CHAT_MESSAGE_TYPES.TEXT;

  const cleanReply =
    replyTo && replyTo.id
      ? {
          id: String(replyTo.id),
          senderName: String(replyTo.senderName || '').slice(0, 60),
          text: String(replyTo.text || 'صورة مرفقة').slice(0, 110),
        }
      : null;

  const subCol = fb.collection(fb.db, SECRET_CHATS_COLLECTION, cleanRoomId, 'messages');
  const msgRef = await fb.addDoc(subCol, {
    text: cleanText,
    type: finalType,
    mediaUrl: cleanMedia,
    mediaCaption: String(mediaCaption || '').trim().slice(0, 180),
    replyTo: cleanReply,
    senderUid: actor.uid,
    senderName: actor.name,
    senderRole: actor.role,
    isPinned: false,
    isDeleted: false,
    createdAt: fb.serverTimestamp(),
  });

  const previewText = cleanText
    ? cleanText.replace(/\s+/g, ' ').slice(0, 110)
    : 'صورة مرفقة';

  await fb.updateDoc(fb.doc(fb.db, SECRET_CHATS_COLLECTION, cleanRoomId), {
    lastMessageText: previewText,
    lastMessageType: finalType,
    lastMessageSenderUid: actor.uid,
    lastMessageSenderName: actor.name,
    lastMessageAt: fb.serverTimestamp(),
    updatedAt: fb.serverTimestamp(),
    [`lastReadBy.${actor.uid}`]: Date.now(),
  });

  return { ok: true, id: msgRef.id };
}

export async function markSecretRoomAsRead(roomId) {
  const cleanId = String(roomId || '').trim();
  const myUid = getActorInfo().uid;
  if (!cleanId || !myUid) return;

  try {
    await fb.updateDoc(fb.doc(fb.db, SECRET_CHATS_COLLECTION, cleanId), {
      [`lastReadBy.${myUid}`]: Date.now(),
    });
  } catch {
    // تجاهل
  }
}

export async function toggleSecretRoomFlag(roomId, fieldName, nextValue) {
  const cleanId = String(roomId || '').trim();
  const myUid = getActorInfo().uid;
  if (!cleanId || !myUid || !['pinnedBy', 'mutedBy'].includes(fieldName)) return;

  await fb.updateDoc(fb.doc(fb.db, SECRET_CHATS_COLLECTION, cleanId), {
    [`${fieldName}.${myUid}`]: Boolean(nextValue),
  });
}

export async function togglePinSecretMessage(roomId, messageId, nextPinned) {
  const rId = String(roomId || '').trim();
  const mId = String(messageId || '').trim();
  if (!rId || !mId) return;
  await fb.updateDoc(fb.doc(fb.db, SECRET_CHATS_COLLECTION, rId, 'messages', mId), {
    isPinned: Boolean(nextPinned),
  });
}

export async function deleteSecretMessage(roomId, messageId) {
  const rId = String(roomId || '').trim();
  const mId = String(messageId || '').trim();
  if (!rId || !mId) return;
  await fb.updateDoc(fb.doc(fb.db, SECRET_CHATS_COLLECTION, rId, 'messages', mId), {
    isDeleted: true,
    text: '',
    mediaUrl: '',
    mediaCaption: '',
    isPinned: false,
  });
}

export async function deleteSecretChatRoom(roomId) {
  const rId = String(roomId || '').trim();
  if (!rId) throw new Error('معرّف الغرفة غير صالح.');
  await fb.deleteDoc(fb.doc(fb.db, SECRET_CHATS_COLLECTION, rId));
  return { ok: true, roomId: rId };
}

// =============================================================================
// 4. مركز الإشعارات والتعاميم الإدارية (announcements + read_receipts)
// =============================================================================

function getLocalReadAlertIds() {
  try {
    const raw = window.localStorage.getItem(LOCAL_READ_ALERTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function saveLocalReadAlertId(alertId) {
  try {
    const set = getLocalReadAlertIds();
    set.add(String(alertId));
    window.localStorage.setItem(LOCAL_READ_ALERTS_KEY, JSON.stringify(Array.from(set).slice(-120)));
  } catch {
    // تجاهل
  }
}

export function normalizeAnnouncement(id, raw = {}, readSet = new Set()) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  const priority = Object.values(ANNOUNCEMENT_PRIORITIES).includes(data.priority)
    ? data.priority
    : ANNOUNCEMENT_PRIORITIES.NORMAL;

  return {
    id: String(id || data.id || ''),
    title: String(data.title || '').trim(),
    body: String(data.body || '').trim(),
    priority,
    targetRoute: String(data.targetRoute || '').trim(),
    isPinned: Boolean(data.isPinned),
    createdByUid: String(data.createdByUid || ''),
    createdByName: String(data.createdByName || 'الإدارة التحريرية').trim(),
    isRead: readSet.has(String(id || data.id || '')),
    createdAt,
    createdAtMs: createdAt ? createdAt.getTime() : 0,
  };
}

export function subscribeAnnouncements({ onData, onError, maxItems = 50 } = {}) {
  const colRef = fb.collection(fb.db, ANNOUNCEMENTS_COLLECTION);
  let activeUnsub = null;
  let closed = false;

  const sortAlerts = (list) =>
    [...list].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return b.createdAtMs - a.createdAtMs;
    });

  const attach = (q, allowFallback) => {
    if (closed) return;
    activeUnsub = fb.onSnapshot(
      q,
      (snap) => {
        if (closed) return;
        const readSet = getLocalReadAlertIds();
        const list = sortAlerts(
          snap.docs.map((d) => normalizeAnnouncement(d.id, d.data(), readSet))
        );

        const unreadAlertsCount = list.filter((a) => !a.isRead).length;
        if (appState.getState().ui?.unreadAlertsCount !== unreadAlertsCount) {
          appState.updateSection('ui', { unreadAlertsCount });
        }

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

export async function createAnnouncement({
  title = '',
  body = '',
  priority = ANNOUNCEMENT_PRIORITIES.NORMAL,
  targetRoute = '',
  isPinned = false,
} = {}) {
  const state = appState.getState();
  if (!canManageAnnouncements(state)) {
    throw new Error('لا تملك صلاحية نشر التعاميم والتنبيهات الإدارية.');
  }

  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body || '').trim();
  if (cleanTitle.length < 3) {
    throw new Error('اكتب عنواناً واضحاً للتنبيه (3 أحرف على الأقل).');
  }
  if (cleanBody.length < 3) {
    throw new Error('اكتب تفاصيل التعميم أو التنبيه.');
  }

  const actor = getActorInfo(state);
  const ref = await fb.addDoc(fb.collection(fb.db, ANNOUNCEMENTS_COLLECTION), {
    title: cleanTitle.slice(0, 140),
    body: cleanBody.slice(0, 1500),
    priority: Object.values(ANNOUNCEMENT_PRIORITIES).includes(priority)
      ? priority
      : ANNOUNCEMENT_PRIORITIES.NORMAL,
    targetRoute: String(targetRoute || '').trim(),
    isPinned: Boolean(isPinned),
    createdByUid: actor.uid,
    createdByName: actor.name,
    createdAt: fb.serverTimestamp(),
    updatedAt: fb.serverTimestamp(),
  });

  // اعتبار الناشر قارئاً لتنبيهه تلقائياً
  saveLocalReadAlertId(ref.id);
  return { ok: true, id: ref.id };
}

export async function markAnnouncementAsRead(alertId) {
  const cleanId = String(alertId || '').trim();
  const actor = getActorInfo();
  if (!cleanId) return;

  saveLocalReadAlertId(cleanId);

  if (actor.uid && typeof fb.setDoc === 'function') {
    try {
      await fb.setDoc(
        fb.doc(fb.db, ANNOUNCEMENTS_COLLECTION, cleanId, 'read_receipts', actor.uid),
        {
          uid: actor.uid,
          name: actor.name,
          readAt: fb.serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // تجاهل
    }
  }
}

export async function deleteAnnouncementById(alertId) {
  const state = appState.getState();
  if (!canManageAnnouncements(state)) {
    throw new Error('لا تملك صلاحية حذف التعاميم الإدارية.');
  }
  const cleanId = String(alertId || '').trim();
  if (!cleanId) throw new Error('معرّف التنبيه غير صالح.');
  await fb.deleteDoc(fb.doc(fb.db, ANNOUNCEMENTS_COLLECTION, cleanId));
  return { ok: true, id: cleanId };
}

// =============================================================================
// 5. إشعارات الهاتف الفورية (Web Push / VAPID + Firestore push_subscriptions)
// =============================================================================

function urlBase64ToUint8Array(base64String) {
  const clean = String(base64String || '').trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function resolveConfiguredVapidPublicKey() {
  const state = appState.getState();
  return String(
    state.settings?.push?.vapidPublicKey ||
      state.settings?.cloudBridge?.vapidPublicKey ||
      constants.CLOUD_BRIDGE?.vapidPublicKey ||
      constants.VAPID_PUBLIC_KEY ||
      ''
  ).trim();
}

function buildDeviceSubId() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'device';
  let hash = 0;
  for (let i = 0; i < ua.length; i += 1) {
    hash = (hash * 31 + ua.charCodeAt(i)) | 0;
  }
  return `dev_${Math.abs(hash).toString(36)}`;
}

export async function getPhonePushStatus() {
  const supported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator;
  const pushManagerSupported = supported && 'PushManager' in window;
  const permission = supported ? Notification.permission : 'unsupported';
  const vapidPublicKey = resolveConfiguredVapidPublicKey();

  let hasActiveSubscription = false;
  let endpoint = '';

  if (pushManagerSupported) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        hasActiveSubscription = true;
        endpoint = sub.endpoint || '';
      }
    } catch {
      // تجاهل
    }
  }

  return {
    supported,
    pushManagerSupported,
    permission,
    vapidPublicKey,
    hasActiveSubscription,
    endpoint,
  };
}

export async function enablePhonePushNotifications({ customVapidKey = '' } = {}) {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    throw new Error('متصفح هذا الجهاز لا يدعم إشعارات النظام.');
  }

  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    throw new Error('تم رفض إذن الإشعارات؛ اسمح بها من إعدادات المتصفح ثم أعد المحاولة.');
  }

  const actor = getActorInfo();
  if (!actor.uid) throw new Error('يجب تسجيل الدخول لتفعيل الإشعارات.');

  const vapidKey = String(customVapidKey || resolveConfiguredVapidPublicKey()).trim();
  let subscriptionJson = null;

  if ('serviceWorker' in navigator && 'PushManager' in window && vapidKey) {
    const reg =
      (await navigator.serviceWorker.getRegistration()) ||
      (await navigator.serviceWorker.ready);
    if (reg?.pushManager) {
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey),
        });
      }
      subscriptionJson = sub.toJSON();
    }
  }

  const subId = buildDeviceSubId();
  if (typeof fb.setDoc === 'function') {
    await fb.setDoc(
      fb.doc(fb.db, STAFF_COLLECTION, actor.uid, 'push_subscriptions', subId),
      {
        uid: actor.uid,
        name: actor.name,
        enabled: true,
        permission: perm,
        hasVapidSubscription: Boolean(subscriptionJson),
        subscription: subscriptionJson,
        endpoint: subscriptionJson?.endpoint || '',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 180) : '',
        updatedAt: fb.serverTimestamp(),
      },
      { merge: true }
    );
  }

  return {
    ok: true,
    permission: perm,
    hasVapidSubscription: Boolean(subscriptionJson),
  };
}

export async function disablePhonePushNotifications() {
  const actor = getActorInfo();

  if ('serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) await sub.unsubscribe();
    } catch {
      // تجاهل
    }
  }

  if (actor.uid) {
    try {
      await fb.deleteDoc(
        fb.doc(fb.db, STAFF_COLLECTION, actor.uid, 'push_subscriptions', buildDeviceSubId())
      );
    } catch {
      // تجاهل
    }
  }

  return { ok: true };
}

export async function sendLocalTestPhoneNotification() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    throw new Error('الإشعارات غير مدعومة على هذا المتصفح.');
  }
  if (Notification.permission !== 'granted') {
    throw new Error('فعّل إذن إشعارات الهاتف أولاً قبل التجربة.');
  }

  const title = 'استوديو حجرية برس — اختبار الإشعار';
  const options = {
    body: 'إشعارات الهاتف تعمل بنجاح على هذا الجهاز.',
    icon: './assets/icons/studio-icon.svg',
    badge: './assets/icons/studio-icon.svg',
    dir: 'rtl',
    lang: 'ar',
    tag: 'hp-test-notif',
  };

  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return { ok: true };
      }
    } catch {
      // ننتقل للإشعار المباشر
    }
  }

  new Notification(title, options);
  return { ok: true };
}

// === END OF js/services/comms-service.js ===
