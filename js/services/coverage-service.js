// =============================================================================
// خدمة «ملفات القضايا الحية» و«التغطيات المباشرة» — استوديو حجرية برس
// إدارة ملفات القضايا + ربط المقالات + غرفة البث التحريري المباشر وتحديثاتها اللحظية
// مزامنة فورية مع Firestore + مزامنة عدّاد التغطيات النشطة + رفع صور مضغوط لـ R2
// =============================================================================

import {
  AUTHOR_VISIBILITY,
  COLLECTIONS,
  DEFAULT_SECTIONS,
  ORG_INFO,
  YEMEN_GOVERNORATES,
} from '../config/constants.js';
import * as fb from '../config/firebase-config.js';
import {
  getState,
  hasPermission,
  isActiveStaff,
  isAdmin,
  isDeveloper,
  updateSection,
} from '../core/state.js';
import { normalizeToDate } from '../core/ui.js';
import * as mediaService from './media-service.js';
import { buildArabicSlug, normalizeTags } from './posts-service.js';

const DOSSIERS_COLLECTION = COLLECTIONS?.DOSSIERS || 'dossiers';
const LIVE_COLLECTION = COLLECTIONS?.LIVE_COVERAGES || COLLECTIONS?.LIVE || 'liveCoverages';
const POSTS_COLLECTION = COLLECTIONS?.POSTS || 'posts';

// =============================================================================
// 1. ثوابت حالات ملفات القضايا، التغطيات الحية، وأنواع تحديثات البث المباشر
// =============================================================================

export const DOSSIER_STATUSES = Object.freeze({
  ACTIVE: 'active',
  MONITORING: 'monitoring',
  CLOSED: 'closed',
});

export const DOSSIER_STATUS_META = Object.freeze({
  active: { label: 'ملف نشط', icon: 'flame', pillClass: 'is-active' },
  monitoring: { label: 'قيد المتابعة', icon: 'eye', pillClass: 'is-monitoring' },
  closed: { label: 'مغلق ومؤرشف', icon: 'archive', pillClass: 'is-closed' },
});

export const LIVE_STATUSES = Object.freeze({
  LIVE: 'live',
  PAUSED: 'paused',
  ENDED: 'ended',
});

export const LIVE_STATUS_META = Object.freeze({
  live: { label: 'مباشر الآن', icon: 'radio', pillClass: 'is-live' },
  paused: { label: 'متوقفة مؤقتاً', icon: 'pause-circle', pillClass: 'is-paused' },
  ended: { label: 'تغطية منتهية', icon: 'check-circle-2', pillClass: 'is-ended' },
});

export const LIVE_UPDATE_TYPES = Object.freeze({
  BREAKING: 'breaking',
  UPDATE: 'update',
  STATEMENT: 'statement',
  MEDIA: 'media',
  CORRECTION: 'correction',
});

export const LIVE_UPDATE_TYPE_META = Object.freeze({
  breaking: { label: 'عاجل', icon: 'zap', toneClass: 'is-breaking' },
  update: { label: 'تحديث ميداني', icon: 'radio', toneClass: 'is-update' },
  statement: { label: 'تصريح', icon: 'quote', toneClass: 'is-statement' },
  media: { label: 'عدسة الميدان', icon: 'camera', toneClass: 'is-media' },
  correction: { label: 'توضيح وتصحيح', icon: 'info', toneClass: 'is-correction' },
});

// =============================================================================
// 2. مصفوفة الصلاحيات والمساعدات الداخلية
// =============================================================================

export function canManageDossiers(state = getState()) {
  if (!isActiveStaff(state)) return false;
  return (
    isAdmin(state) ||
    isDeveloper(state) ||
    hasPermission('canManageDossiers', state) ||
    hasPermission('canReview', state)
  );
}

export function canDeleteDossier(state = getState()) {
  if (!isActiveStaff(state)) return false;
  return isAdmin(state) || isDeveloper(state) || hasPermission('canDeletePosts', state);
}

export function canManageLiveCoverage(state = getState()) {
  if (!isActiveStaff(state)) return false;
  return (
    isAdmin(state) ||
    isDeveloper(state) ||
    hasPermission('canManageLive', state) ||
    hasPermission('canReview', state)
  );
}

export function canPostLiveUpdate(state = getState()) {
  if (!isActiveStaff(state)) return false;
  return (
    canManageLiveCoverage(state) ||
    hasPermission('canPublishDirect', state) ||
    hasPermission('canPublishDirectly', state) ||
    hasPermission('canPublish', state) ||
    hasPermission('canWrite', state)
  );
}

export function canDeleteLiveCoverage(state = getState()) {
  if (!isActiveStaff(state)) return false;
  return isAdmin(state) || isDeveloper(state) || hasPermission('canDeletePosts', state);
}

function getActorInfo(state = getState()) {
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  return {
    uid: user.uid || staff.uid || '',
    name: staff.displayName || user.displayName || ORG_INFO.defaultAuthorName,
  };
}

function resolveSectionName(sectionId, state = getState()) {
  const list =
    Array.isArray(state.settings?.sections) && state.settings.sections.length > 0
      ? state.settings.sections
      : DEFAULT_SECTIONS;
  const found = list.find((s) => s.id === sectionId);
  return found ? found.name : sectionId || 'ملفات خاصة';
}

function resolveGovernorateName(govId) {
  const found = YEMEN_GOVERNORATES.find((g) => g.id === govId);
  return found ? found.name : govId || '';
}

export function normalizeKeyFacts(rawFacts) {
  let list = [];
  if (Array.isArray(rawFacts)) {
    list = rawFacts;
  } else if (typeof rawFacts === 'string') {
    list = rawFacts.split(/\r?\n+/);
  }
  return list
    .map((line) => String(line || '').replace(/^[-•*]\s*/, '').trim().slice(0, 180))
    .filter(Boolean)
    .slice(0, 8);
}

/**
 * رفع صورة غلاف أو صورة تحديث ميداني عبر ضغطها على Canvas وإرسالها إلى Cloudflare R2.
 */
export async function uploadCoveragePhotoFile(file, { folder = 'coverage/media' } = {}) {
  if (!(file instanceof Blob)) {
    throw new Error('لم يتم اختيار ملف صورة صالح.');
  }
  if (typeof mediaService.uploadCanvasImage !== 'function') {
    throw new Error('خدمة رفع الوسائط غير متاحة حالياً.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذّرت قراءة ملف الصورة المختار.'));
      el.src = objectUrl;
    });

    const maxSide = 1600;
    const iw = img.naturalWidth || img.width || 1200;
    const ih = img.naturalHeight || img.height || 800;
    const scale = Math.min(1, maxSide / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذّر تجهيز الصورة للرفع.');
    ctx.drawImage(img, 0, 0, w, h);

    const safeName = `${Date.now().toString(36)}.webp`;
    return await mediaService.uploadCanvasImage(canvas, {
      folder,
      fileName: safeName,
      quality: 0.88,
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// =============================================================================
// 3. ملفات القضايا الحية (Dossiers): تطبيع، اشتراك لحظي، حفظ، وربط المقالات
// =============================================================================

export function normalizeDossierRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  const updatedAt = normalizeToDate(data.updatedAt) || createdAt;
  const status = Object.values(DOSSIER_STATUSES).includes(data.status)
    ? data.status
    : DOSSIER_STATUSES.ACTIVE;

  return {
    id: String(id || data.id || ''),
    title: String(data.title || '').trim(),
    slug: String(data.slug || ''),
    summary: String(data.summary || '').trim(),
    keyFacts: normalizeKeyFacts(data.keyFacts),
    status,
    sectionId: String(data.sectionId || 'local'),
    sectionName: String(data.sectionName || resolveSectionName(data.sectionId)),
    governorateId: String(data.governorateId || ''),
    governorateName: String(data.governorateName || resolveGovernorateName(data.governorateId)),
    tags: normalizeTags(data.tags),
    coverImageUrl: String(data.coverImageUrl || '').trim(),
    coverImageKey: String(data.coverImageKey || '').trim(),
    isPinned: Boolean(data.isPinned),
    isFeatured: Boolean(data.isFeatured),
    createdByUid: String(data.createdByUid || ''),
    createdByName: String(data.createdByName || ORG_INFO.defaultAuthorName),
    updatedByName: String(data.updatedByName || ''),
    createdAt,
    updatedAt,
    updatedAtMs: updatedAt ? updatedAt.getTime() : 0,
  };
}

function sortDossiers(list) {
  const statusRank = { active: 0, monitoring: 1, closed: 2 };
  return [...list].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    const srA = statusRank[a.status] ?? 9;
    const srB = statusRank[b.status] ?? 9;
    if (srA !== srB) return srA - srB;
    return b.updatedAtMs - a.updatedAtMs;
  });
}

export function subscribeDossiers({ onData, onError, maxItems = 100 } = {}) {
  const colRef = fb.collection(fb.db, DOSSIERS_COLLECTION);
  let activeUnsub = null;
  let closed = false;

  const attach = (q, allowFallback) => {
    if (closed) return;
    activeUnsub = fb.onSnapshot(
      q,
      (snap) => {
        if (closed) return;
        const normalized = snap.docs.map((d) => normalizeDossierRecord(d.id, d.data()));
        if (typeof onData === 'function') onData(sortDossiers(normalized));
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

export async function listDossiers({ maxItems = 100 } = {}) {
  const colRef = fb.collection(fb.db, DOSSIERS_COLLECTION);
  let snap;
  try {
    snap = await fb.getDocs(fb.query(colRef, fb.orderBy('updatedAt', 'desc'), fb.limit(maxItems)));
  } catch {
    snap = await fb.getDocs(fb.query(colRef, fb.limit(maxItems)));
  }
  return sortDossiers(snap.docs.map((d) => normalizeDossierRecord(d.id, d.data())));
}

export async function getDossierById(dossierId) {
  const id = String(dossierId || '').trim();
  if (!id) return null;
  const snap = await fb.getDoc(fb.doc(fb.db, DOSSIERS_COLLECTION, id));
  if (!snap.exists()) return null;
  return normalizeDossierRecord(snap.id, snap.data());
}

export async function saveDossier(input = {}, { dossierId = '' } = {}) {
  const state = getState();
  if (!canManageDossiers(state)) {
    throw new Error('لا تملك صلاحية إنشاء أو تعديل ملفات القضايا.');
  }

  const title = String(input.title || '').trim();
  if (title.length < 3) {
    throw new Error('اكتب عنواناً واضحاً لملف القضية (3 أحرف على الأقل).');
  }

  const actor = getActorInfo(state);
  const sectionId = String(input.sectionId || 'local').trim();
  const governorateId = String(input.governorateId || '').trim();
  const status = Object.values(DOSSIER_STATUSES).includes(input.status)
    ? input.status
    : DOSSIER_STATUSES.ACTIVE;
  const cleanId = String(dossierId || '').trim();

  const payload = {
    title: title.slice(0, 140),
    slug: String(input.slug || '').trim() || buildArabicSlug(title, cleanId),
    summary: String(input.summary || '').trim().slice(0, 600),
    keyFacts: normalizeKeyFacts(input.keyFacts),
    status,
    sectionId,
    sectionName: resolveSectionName(sectionId, state),
    governorateId,
    governorateName: resolveGovernorateName(governorateId),
    tags: normalizeTags(input.tags),
    coverImageUrl: String(input.coverImageUrl || '').trim(),
    coverImageKey: String(input.coverImageKey || '').trim(),
    isPinned: Boolean(input.isPinned),
    isFeatured: Boolean(input.isFeatured),
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  };

  if (cleanId) {
    await fb.updateDoc(fb.doc(fb.db, DOSSIERS_COLLECTION, cleanId), payload);
    return { ok: true, id: cleanId };
  }

  payload.createdByUid = actor.uid;
  payload.createdByName = actor.name;
  payload.createdAt = fb.serverTimestamp();
  const ref = await fb.addDoc(fb.collection(fb.db, DOSSIERS_COLLECTION), payload);
  return { ok: true, id: ref.id };
}

export async function updateDossierFlags(dossierId, patch = {}) {
  const state = getState();
  if (!canManageDossiers(state)) {
    throw new Error('لا تملك صلاحية تعديل حالة ملف القضية.');
  }
  const id = String(dossierId || '').trim();
  if (!id) throw new Error('معرّف ملف القضية غير صالح.');

  const actor = getActorInfo(state);
  const updateData = {
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  };

  if (patch.status && Object.values(DOSSIER_STATUSES).includes(patch.status)) {
    updateData.status = patch.status;
  }
  if (typeof patch.isPinned === 'boolean') updateData.isPinned = patch.isPinned;
  if (typeof patch.isFeatured === 'boolean') updateData.isFeatured = patch.isFeatured;

  await fb.updateDoc(fb.doc(fb.db, DOSSIERS_COLLECTION, id), updateData);
  return { ok: true, id };
}

export async function deleteDossierById(dossierId) {
  const state = getState();
  if (!canDeleteDossier(state)) {
    throw new Error('لا تملك صلاحية حذف ملفات القضايا.');
  }
  const id = String(dossierId || '').trim();
  if (!id) throw new Error('معرّف ملف القضية غير صالح.');

  await fb.deleteDoc(fb.doc(fb.db, DOSSIERS_COLLECTION, id));
  return { ok: true, id };
}

export async function linkPostToDossier(postId, dossierId) {
  const state = getState();
  if (!canManageDossiers(state)) {
    throw new Error('لا تملك صلاحية ربط المنشورات بملفات القضايا.');
  }
  const pId = String(postId || '').trim();
  const dId = String(dossierId || '').trim();
  if (!pId || !dId) throw new Error('البيانات المطلوبة للربط غير مكتملة.');

  const actor = getActorInfo(state);
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, pId), {
    dossierId: dId,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  try {
    await fb.updateDoc(fb.doc(fb.db, DOSSIERS_COLLECTION, dId), {
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      updatedAt: fb.serverTimestamp(),
    });
  } catch {
    // تجاهل
  }

  return { ok: true, postId: pId, dossierId: dId };
}

export async function unlinkPostFromDossier(postId) {
  const state = getState();
  if (!canManageDossiers(state)) {
    throw new Error('لا تملك صلاحية فك ربط المنشورات.');
  }
  const pId = String(postId || '').trim();
  if (!pId) throw new Error('معرّف المنشور غير صالح.');

  const actor = getActorInfo(state);
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, pId), {
    dossierId: '',
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });
  return { ok: true, postId: pId };
}

// =============================================================================
// 4. التغطيات الحية المباشرة (Live Coverages) وتحديثاتها المتتابعة لحظياً
// =============================================================================

export function normalizeLiveCoverageRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  const updatedAt = normalizeToDate(data.updatedAt) || createdAt;
  const startedAt = normalizeToDate(data.startedAt) || createdAt;
  const endedAt = normalizeToDate(data.endedAt);
  const latestUpdateAt = normalizeToDate(data.latestUpdateAt) || updatedAt;

  const status = Object.values(LIVE_STATUSES).includes(data.status)
    ? data.status
    : LIVE_STATUSES.LIVE;

  return {
    id: String(id || data.id || ''),
    title: String(data.title || '').trim(),
    slug: String(data.slug || ''),
    summary: String(data.summary || '').trim(),
    status,
    sectionId: String(data.sectionId || 'local'),
    sectionName: String(data.sectionName || resolveSectionName(data.sectionId)),
    governorateId: String(data.governorateId || ''),
    governorateName: String(data.governorateName || resolveGovernorateName(data.governorateId)),
    tags: normalizeTags(data.tags),
    coverImageUrl: String(data.coverImageUrl || '').trim(),
    coverImageKey: String(data.coverImageKey || '').trim(),
    isBreaking: Boolean(data.isBreaking),
    isPinned: Boolean(data.isPinned),
    updatesCount: Math.max(0, Number(data.updatesCount) || 0),
    latestUpdateText: String(data.latestUpdateText || '').trim(),
    latestUpdateType: String(data.latestUpdateType || LIVE_UPDATE_TYPES.UPDATE),
    latestUpdateAt,
    createdByUid: String(data.createdByUid || ''),
    createdByName: String(data.createdByName || ORG_INFO.defaultAuthorName),
    startedAt,
    endedAt,
    createdAt,
    updatedAt,
    updatedAtMs: updatedAt ? updatedAt.getTime() : 0,
  };
}

export function normalizeLiveUpdateRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  const updatedAt = normalizeToDate(data.updatedAt) || createdAt;

  const authorVisibility =
    data.authorVisibility === AUTHOR_VISIBILITY.PERSONAL
      ? AUTHOR_VISIBILITY.PERSONAL
      : AUTHOR_VISIBILITY.INSTITUTION;

  const publicAuthorName =
    String(data.publicAuthorName || '').trim() ||
    (authorVisibility === AUTHOR_VISIBILITY.PERSONAL
      ? String(data.authorName || ORG_INFO.defaultAuthorName)
      : ORG_INFO.defaultAuthorName);

  const type = Object.values(LIVE_UPDATE_TYPES).includes(data.type)
    ? data.type
    : LIVE_UPDATE_TYPES.UPDATE;

  return {
    id: String(id || data.id || ''),
    title: String(data.title || '').trim(),
    body: String(data.body || '').trim(),
    type,
    sourceLabel: String(data.sourceLabel || '').trim(),
    mediaUrl: String(data.mediaUrl || '').trim(),
    mediaCaption: String(data.mediaCaption || '').trim(),
    isPinned: Boolean(data.isPinned),
    authorUid: String(data.authorUid || ''),
    authorName: String(data.authorName || ORG_INFO.defaultAuthorName),
    authorVisibility,
    publicAuthorName,
    createdAt,
    updatedAt,
    createdAtMs: createdAt ? createdAt.getTime() : 0,
  };
}

function sortLiveCoverages(list) {
  const rank = { live: 0, paused: 1, ended: 2 };
  return [...list].sort((a, b) => {
    const rA = rank[a.status] ?? 9;
    const rB = rank[b.status] ?? 9;
    if (rA !== rB) return rA - rB;
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.updatedAtMs - a.updatedAtMs;
  });
}

export function subscribeLiveCoverages({ onData, onError, maxItems = 80 } = {}) {
  const colRef = fb.collection(fb.db, LIVE_COLLECTION);
  let activeUnsub = null;
  let closed = false;

  const attach = (q, allowFallback) => {
    if (closed) return;
    activeUnsub = fb.onSnapshot(
      q,
      (snap) => {
        if (closed) return;
        const normalized = sortLiveCoverages(
          snap.docs.map((d) => normalizeLiveCoverageRecord(d.id, d.data()))
        );
        // مزامنة عدّاد التغطيات الحية النشطة مع غرفة الأخبار والشريط السفلي
        const activeLiveCount = normalized.filter((c) => c.status === LIVE_STATUSES.LIVE).length;
        if (getState().ui?.activeLiveCount !== activeLiveCount) {
          updateSection('ui', { activeLiveCount });
        }
        if (typeof onData === 'function') onData(normalized);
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

export async function saveLiveCoverage(input = {}, { coverageId = '' } = {}) {
  const state = getState();
  if (!canManageLiveCoverage(state)) {
    throw new Error('لا تملك صلاحية إنشاء أو تعديل التغطيات الحية.');
  }

  const title = String(input.title || '').trim();
  if (title.length < 3) {
    throw new Error('اكتب عنواناً واضحاً للتغطية الحية (3 أحرف على الأقل).');
  }

  const actor = getActorInfo(state);
  const sectionId = String(input.sectionId || 'local').trim();
  const governorateId = String(input.governorateId || '').trim();
  const status = Object.values(LIVE_STATUSES).includes(input.status)
    ? input.status
    : LIVE_STATUSES.LIVE;
  const cleanId = String(coverageId || '').trim();

  const payload = {
    title: title.slice(0, 140),
    slug: String(input.slug || '').trim() || buildArabicSlug(title, cleanId),
    summary: String(input.summary || '').trim().slice(0, 500),
    status,
    sectionId,
    sectionName: resolveSectionName(sectionId, state),
    governorateId,
    governorateName: resolveGovernorateName(governorateId),
    tags: normalizeTags(input.tags),
    coverImageUrl: String(input.coverImageUrl || '').trim(),
    coverImageKey: String(input.coverImageKey || '').trim(),
    isBreaking: Boolean(input.isBreaking),
    isPinned: Boolean(input.isPinned),
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  };

  if (cleanId) {
    await fb.updateDoc(fb.doc(fb.db, LIVE_COLLECTION, cleanId), payload);
    return { ok: true, id: cleanId };
  }

  payload.updatesCount = 0;
  payload.latestUpdateText = '';
  payload.latestUpdateType = LIVE_UPDATE_TYPES.UPDATE;
  payload.createdByUid = actor.uid;
  payload.createdByName = actor.name;
  payload.startedAt = fb.serverTimestamp();
  payload.createdAt = fb.serverTimestamp();

  const ref = await fb.addDoc(fb.collection(fb.db, LIVE_COLLECTION), payload);
  return { ok: true, id: ref.id };
}

export async function setLiveCoverageStatus(coverageId, nextStatus) {
  const state = getState();
  if (!canManageLiveCoverage(state)) {
    throw new Error('لا تملك صلاحية تغيير حالة التغطية الحية.');
  }
  const id = String(coverageId || '').trim();
  if (!id || !Object.values(LIVE_STATUSES).includes(nextStatus)) {
    throw new Error('بيانات حالة التغطية غير صالحة.');
  }

  const actor = getActorInfo(state);
  const patch = {
    status: nextStatus,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  };
  if (nextStatus === LIVE_STATUSES.ENDED) {
    patch.endedAt = fb.serverTimestamp();
    patch.isBreaking = false;
  }

  await fb.updateDoc(fb.doc(fb.db, LIVE_COLLECTION, id), patch);
  return { ok: true, id, status: nextStatus };
}

export async function toggleLiveCoverageFlags(coverageId, patch = {}) {
  const state = getState();
  if (!canManageLiveCoverage(state)) {
    throw new Error('لا تملك صلاحية تعديل إعدادات التغطية.');
  }
  const id = String(coverageId || '').trim();
  if (!id) throw new Error('معرّف التغطية غير صالح.');

  const actor = getActorInfo(state);
  const updateData = {
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  };
  if (typeof patch.isBreaking === 'boolean') updateData.isBreaking = patch.isBreaking;
  if (typeof patch.isPinned === 'boolean') updateData.isPinned = patch.isPinned;

  await fb.updateDoc(fb.doc(fb.db, LIVE_COLLECTION, id), updateData);
  return { ok: true, id };
}

export async function deleteLiveCoverageById(coverageId) {
  const state = getState();
  if (!canDeleteLiveCoverage(state)) {
    throw new Error('لا تملك صلاحية حذف التغطيات الحية.');
  }
  const id = String(coverageId || '').trim();
  if (!id) throw new Error('معرّف التغطية غير صالح.');
  await fb.deleteDoc(fb.doc(fb.db, LIVE_COLLECTION, id));
  return { ok: true, id };
}

export async function linkPostToLiveCoverage(postId, coverageId) {
  const state = getState();
  if (!canManageLiveCoverage(state)) {
    throw new Error('لا تملك صلاحية ربط المنشورات بالتغطيات الحية.');
  }
  const pId = String(postId || '').trim();
  const cId = String(coverageId || '').trim();
  if (!pId || !cId) throw new Error('البيانات المطلوبة للربط غير مكتملة.');

  const actor = getActorInfo(state);
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, pId), {
    liveCoverageId: cId,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });
  return { ok: true, postId: pId, coverageId: cId };
}

export async function unlinkPostFromLiveCoverage(postId) {
  const state = getState();
  if (!canManageLiveCoverage(state)) {
    throw new Error('لا تملك صلاحية فك ربط المنشورات.');
  }
  const pId = String(postId || '').trim();
  if (!pId) throw new Error('معرّف المنشور غير صالح.');

  const actor = getActorInfo(state);
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, pId), {
    liveCoverageId: '',
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });
  return { ok: true, postId: pId };
}

// =============================================================================
// 5. تحديثات الخط الزمني داخل التغطية الحية (liveCoverages/{id}/updates)
// =============================================================================

export function subscribeLiveUpdates(coverageId, { onData, onError, maxItems = 150 } = {}) {
  const id = String(coverageId || '').trim();
  if (!id) return () => {};

  const subCol = fb.collection(fb.db, LIVE_COLLECTION, id, 'updates');
  let activeUnsub = null;
  let closed = false;

  const sortUpdates = (items) =>
    [...items].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return b.createdAtMs - a.createdAtMs;
    });

  const attach = (q, allowFallback) => {
    if (closed) return;
    activeUnsub = fb.onSnapshot(
      q,
      (snap) => {
        if (closed) return;
        const normalized = sortUpdates(
          snap.docs.map((d) => normalizeLiveUpdateRecord(d.id, d.data()))
        );
        if (typeof onData === 'function') onData(normalized);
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

export async function addLiveUpdate(coverageId, input = {}, currentUpdatesCount = 0) {
  const state = getState();
  if (!canPostLiveUpdate(state)) {
    throw new Error('لا تملك صلاحية بث التحديثات المباشرة.');
  }

  const cId = String(coverageId || '').trim();
  if (!cId) throw new Error('معرّف التغطية غير صالح.');

  const title = String(input.title || '').trim();
  const body = String(input.body || '').trim();
  if (!title && body.length < 3) {
    throw new Error('اكتب نص التحديث الميداني أولاً قبل البث.');
  }

  const actor = getActorInfo(state);
  const type = Object.values(LIVE_UPDATE_TYPES).includes(input.type)
    ? input.type
    : LIVE_UPDATE_TYPES.UPDATE;

  // سرية الكاتب افتراضياً («حجرية برس») إلا إذا فعّل الصحفي إظهار اسمه صراحة
  const authorVisibility =
    input.authorVisibility === AUTHOR_VISIBILITY.PERSONAL
      ? AUTHOR_VISIBILITY.PERSONAL
      : AUTHOR_VISIBILITY.INSTITUTION;
  const publicAuthorName =
    authorVisibility === AUTHOR_VISIBILITY.PERSONAL
      ? actor.name
      : ORG_INFO.defaultAuthorName;

  const entryPayload = {
    title: title.slice(0, 140),
    body: body.slice(0, 2000),
    type,
    sourceLabel: String(input.sourceLabel || '').trim().slice(0, 80),
    mediaUrl: String(input.mediaUrl || '').trim(),
    mediaCaption: String(input.mediaCaption || '').trim().slice(0, 160),
    isPinned: Boolean(input.isPinned),
    authorUid: actor.uid,
    authorName: actor.name,
    authorVisibility,
    publicAuthorName,
    createdAt: fb.serverTimestamp(),
    updatedAt: fb.serverTimestamp(),
  };

  const subCol = fb.collection(fb.db, LIVE_COLLECTION, cId, 'updates');
  const createdRef = await fb.addDoc(subCol, entryPayload);

  // تحديث ملخص التغطية الأم لآخر نبض مباشر
  const summaryLine = (title || body).replace(/\s+/g, ' ').trim().slice(0, 140);
  try {
    await fb.updateDoc(fb.doc(fb.db, LIVE_COLLECTION, cId), {
      updatesCount: Math.max(1, Number(currentUpdatesCount || 0) + 1),
      latestUpdateText: summaryLine,
      latestUpdateType: type,
      latestUpdateAt: fb.serverTimestamp(),
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      updatedAt: fb.serverTimestamp(),
    });
  } catch {
    // تجاهل إذا فشل تحديث الملخص الثانوي
  }

  return { ok: true, id: createdRef.id };
}

export async function updateLiveUpdate(coverageId, updateId, patch = {}) {
  const state = getState();
  if (!canPostLiveUpdate(state)) {
    throw new Error('لا تملك صلاحية تعديل هذا التحديث.');
  }
  const cId = String(coverageId || '').trim();
  const uId = String(updateId || '').trim();
  if (!cId || !uId) throw new Error('معرّف التحديث غير صالح.');

  const data = { updatedAt: fb.serverTimestamp() };
  if (typeof patch.title === 'string') data.title = patch.title.trim().slice(0, 140);
  if (typeof patch.body === 'string') data.body = patch.body.trim().slice(0, 2000);
  if (typeof patch.isPinned === 'boolean') data.isPinned = patch.isPinned;
  if (patch.type && Object.values(LIVE_UPDATE_TYPES).includes(patch.type)) {
    data.type = patch.type;
  }

  await fb.updateDoc(fb.doc(fb.db, LIVE_COLLECTION, cId, 'updates', uId), data);
  return { ok: true, id: uId };
}

export async function deleteLiveUpdate(coverageId, updateId, currentUpdatesCount = 1) {
  const state = getState();
  if (!canManageLiveCoverage(state) && !canDeleteLiveCoverage(state)) {
    throw new Error('لا تملك صلاحية حذف تحديثات التغطية.');
  }
  const cId = String(coverageId || '').trim();
  const uId = String(updateId || '').trim();
  if (!cId || !uId) throw new Error('معرّف التحديث غير صالح.');

  await fb.deleteDoc(fb.doc(fb.db, LIVE_COLLECTION, cId, 'updates', uId));

  try {
    await fb.updateDoc(fb.doc(fb.db, LIVE_COLLECTION, cId), {
      updatesCount: Math.max(0, Number(currentUpdatesCount || 1) - 1),
      updatedAt: fb.serverTimestamp(),
    });
  } catch {
    // تجاهل
  }

  return { ok: true, id: uId };
}

// === END OF js/services/coverage-service.js ===
