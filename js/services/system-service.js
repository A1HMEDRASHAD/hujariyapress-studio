// =============================================================================
// الخدمة السحابية المركزية للنظام والأمان والملاحظات والدعم والإحصائيات
// استوديو حجرية برس (Hujariya Press) — متوافقة تماماً مع قواعد Firestore
// system_settings/* + staff/{uid} + staff/{uid}/notes + support_tickets + analytics_daily
// تشفير رمز PIN عبر Web Crypto (SHA-256 + Salt) + رفع الشعارات والصور والخطوط إلى R2
// + حوكمة مرنة للأقسام والفروع + مكتبة الشعارات السحابية المتعددة بالاسم (studioLogos)
// =============================================================================

import * as constants from '../config/constants.js';
import * as fb from '../config/firebase-config.js';
import * as appState from '../core/state.js';
import { normalizeToDate } from '../core/ui.js';
import * as mediaService from './media-service.js';

const SETTINGS_COLLECTION = constants.COLLECTIONS?.SYSTEM_SETTINGS || 'system_settings';
const STAFF_COLLECTION = constants.COLLECTIONS?.STAFF || 'staff';
const PUBLIC_WRITERS_COLLECTION = constants.COLLECTIONS?.PUBLIC_WRITERS || 'public_writers';
const SUPPORT_COLLECTION = constants.COLLECTIONS?.SUPPORT_TICKETS || 'support_tickets';
const ANALYTICS_COLLECTION = constants.COLLECTIONS?.ANALYTICS_DAILY || 'analytics_daily';
const POSTS_COLLECTION = constants.COLLECTIONS?.POSTS || 'posts';

// =============================================================================
// 1. الثوابت الافتراضية لإعدادات النظام، الملاحظات، والدعم الفني
// =============================================================================

export const EMERGENCY_THEMES = Object.freeze([
  { id: 'crimson-alert', label: 'تنبيه قرمزي حاد', color: '#dc2626' },
  { id: 'amber-warning', label: 'تحذير كهرماني ميداني', color: '#d97706' },
  { id: 'dark-breaking', label: 'طوارئ عاجلة داكنة', color: '#1e161d' },
]);

export const NOTE_COLORS = Object.freeze([
  { id: 'rose', label: 'وردي ناعم', bg: '#fff1f2', border: '#fecdd3' },
  { id: 'white', label: 'أبيض صافي', bg: '#ffffff', border: '#e2e8f0' },
  { id: 'amber', label: 'كهرماني', bg: '#fffbeb', border: '#fde68a' },
  { id: 'mint', label: 'نعناعي', bg: '#ecfdf5', border: '#a7f3d0' },
  { id: 'sky', label: 'سماوي', bg: '#eff6ff', border: '#bfdbfe' },
]);

export const SUPPORT_CATEGORIES = Object.freeze([
  { id: 'bug', label: 'عطل تقني في شاشة', icon: 'bug' },
  { id: 'upload', label: 'مشكلة رفع صور أو ملفات', icon: 'image-off' },
  { id: 'permissions', label: 'استفسار عن صلاحيات', icon: 'key-round' },
  { id: 'feature', label: 'اقتراح تطوير وميزة جديدة', icon: 'sparkles' },
  { id: 'other', label: 'أخرى', icon: 'help-circle' },
]);

export const SUPPORT_STATUS_META = Object.freeze({
  open: { label: 'مفتوحة', toneClass: 'is-open', icon: 'circle-dot' },
  in_progress: { label: 'قيد المعالجة', toneClass: 'is-progress', icon: 'loader' },
  resolved: { label: 'تم الحل', toneClass: 'is-resolved', icon: 'check-circle-2' },
  closed: { label: 'مغلقة', toneClass: 'is-closed', icon: 'archive' },
});

function getActorInfo(state = appState.getState()) {
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  return {
    uid: user.uid || staff.uid || '',
    email: String(user.email || staff.email || '').trim().toLowerCase(),
    name:
      staff.displayName ||
      user.displayName ||
      constants.ORG_INFO?.defaultAuthorName ||
      'عضو كادر',
    role: staff.role || 'correspondent',
  };
}

/**
 * هل يملك العضو الحالي صلاحية إنشاء وتعديل الأقسام والتصنيفات الفرعية؟
 * (محصورة بالحسابات الإدارية: المطور، مدير التحرير، أو من مُنح صلاحية canManageSections).
 */
export function canCurrentUserManageSections(state = appState.getState()) {
  if (!appState.isActiveStaff(state)) return false;
  return (
    appState.isDeveloper(state) ||
    appState.isAdmin(state) ||
    appState.hasPermission('canManageSections', state)
  );
}

/**
 * هل يملك العضو الحالي صلاحية حذف الأقسام أو التصنيفات الفرعية؟
 * (محصورة بحساب مطور المنصة فقط).
 */
export function canCurrentUserDeleteSections(state = appState.getState()) {
  if (!appState.isActiveStaff(state)) return false;
  return appState.isDeveloper(state);
}

/**
 * هل يملك العضو الحالي صلاحية إضافة أو حذف الشعارات السحابية المسماة؟
 * (للمطور والإدارة العليا؛ بينما يحق لجميع الكادر اختيار أي شعار محفوظ باسمه).
 */
export function canCurrentUserManageLogos(state = appState.getState()) {
  if (!appState.isActiveStaff(state)) return false;
  return appState.isDeveloper(state) || appState.isAdmin(state);
}

function normalizeCloudLogosList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const cleaned = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim().slice(0, 60);
    const url = String(item.url || '').trim();
    if (!name || !url) continue;
    const id = String(item.id || `logo_${i}_${Date.now().toString(36)}`).trim();
    if (seen.has(id)) continue;
    seen.add(id);
    cleaned.push({
      id,
      name,
      url,
      key: String(item.key || '').trim(),
      createdAtMs: Number(item.createdAtMs) || 0,
    });
  }
  return cleaned;
}

function normalizeSectionItem(item, index = 0) {
  const raw = item && typeof item === 'object' ? item : {};
  const name = String(raw.name || '').trim().slice(0, 48);
  if (!name) return null;

  const rawId = String(raw.id || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '');
  const id = rawId || `sec_${Date.now().toString(36)}_${index}`;

  const defaultMatch = (constants.DEFAULT_SECTIONS || []).find((s) => s.id === id);
  let subcategories = [];

  if (Array.isArray(raw.subcategories)) {
    subcategories = Array.from(
      new Set(
        raw.subcategories
          .map((sub) => String(sub || '').trim().slice(0, 48))
          .filter(Boolean)
      )
    );
  } else if (typeof raw.subcategories === 'string' && raw.subcategories.trim()) {
    subcategories = Array.from(
      new Set(
        raw.subcategories
          .split(/[,،\n]+/)
          .map((sub) => sub.trim().slice(0, 48))
          .filter(Boolean)
      )
    );
  } else if (defaultMatch && Array.isArray(defaultMatch.subcategories)) {
    subcategories = [...defaultMatch.subcategories];
  }

  return {
    id,
    name,
    icon: String(raw.icon || 'folder').trim(),
    visible: raw.visible !== false,
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : index,
    subcategories,
  };
}

// =============================================================================
// 2. أدوات رفع الشعارات والصور الرمزية وملفات الخطوط إلى Cloudflare R2
// =============================================================================

export async function uploadSystemImageFile(
  file,
  { folder = 'branding', preserveAlpha = true, maxSide = 1024 } = {}
) {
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

    const iw = img.naturalWidth || img.width || 512;
    const ih = img.naturalHeight || img.height || 512;
    const scale = Math.min(1, maxSide / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذّر تجهيز الصورة للرفع.');
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const ext = preserveAlpha ? 'png' : 'webp';
    return await mediaService.uploadCanvasImage(canvas, {
      folder,
      fileName: `sys-${Date.now().toString(36)}.${ext}`,
      mimeType: preserveAlpha ? 'image/png' : 'image/webp',
      quality: 0.92,
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function detectFontFormatInfo(nameOrUrl = '') {
  const clean = String(nameOrUrl || '').split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.woff2')) return { ext: 'woff2', format: 'woff2', mime: 'font/woff2' };
  if (clean.endsWith('.woff')) return { ext: 'woff', format: 'woff', mime: 'font/woff' };
  if (clean.endsWith('.ttf')) return { ext: 'ttf', format: 'truetype', mime: 'font/ttf' };
  if (clean.endsWith('.otf')) return { ext: 'otf', format: 'opentype', mime: 'font/otf' };
  return { ext: '', format: '', mime: 'application/octet-stream' };
}

function buildSafeFontFamilyName(rawInput = '', fallbackBase = '') {
  const cleaned = String(rawInput || '')
    .replace(/["'`;\\{}]/g, '')
    .trim();
  if (/^[A-Za-z][A-Za-z0-9 _-]{1,48}$/.test(cleaned)) {
    return cleaned;
  }

  const asciiBase = String(fallbackBase || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[^A-Za-z0-9]+/g, '')
    .slice(0, 18);
  const stamp = Date.now().toString(36).slice(-5);
  return asciiBase ? `HP_${asciiBase}_${stamp}` : `HPFont_${stamp}`;
}

function buildFontElementId(fontObj = {}) {
  const seed = String(fontObj.id || fontObj.name || fontObj.url || '');
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const safeSlug = String(fontObj.name || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 24);
  return `hp-custom-font-${safeSlug || 'fnt'}-${hash.toString(36)}`;
}

/**
 * رفع ملف خط محلي (TTF / OTF / WOFF / WOFF2) مباشرة من الهاتف إلى Cloudflare R2
 * وتجهيز بطاقة الخط باسم برمجي آمن ليعمل فوراً في المونتاج والدفتر والموقع العام.
 */
export async function uploadSystemFontFile(file, { label = '' } = {}) {
  if (!appState.isDeveloper()) {
    throw new Error('رفع الخطوط المخصّصة محصور بمطور المنصة.');
  }
  if (!(file instanceof File)) {
    throw new Error('يرجى اختيار ملف خط صالح من جهازك.');
  }
  if (typeof mediaService.uploadFontAsset !== 'function') {
    throw new Error('خدمة رفع الخطوط (R2) غير متاحة حالياً.');
  }

  const info = detectFontFormatInfo(file.name);
  if (!info.ext) {
    throw new Error('صيغة الملف غير مدعومة؛ اختر ملف خط بصيغة TTF أو OTF أو WOFF2 أو WOFF.');
  }

  const preparedFile =
    file.type && /^font\//i.test(file.type)
      ? file
      : new File([file], file.name || `font.${info.ext}`, { type: info.mime });

  const uploaded = await mediaService.uploadFontAsset(preparedFile);
  if (!uploaded?.url) {
    throw new Error('اكتمل الرفع لكن لم يُرجع الجسر السحابي رابط الخط.');
  }

  const baseName = String(file.name || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  const displayLabel = String(label || '').trim().slice(0, 64) || baseName || 'خط عربي مخصّص';
  const safeFamily = buildSafeFontFamilyName('', file.name);

  return {
    id: `fnt_${Date.now().toString(36)}`,
    name: safeFamily,
    family: safeFamily,
    label: displayLabel,
    url: uploaded.url,
    key: uploaded.key || '',
    format: info.format,
    ext: info.ext,
    source: 'r2',
    size: Number(uploaded.size || file.size || 0),
  };
}

export async function deleteUploadedFontAsset(key = '') {
  const cleanKey = String(key || '').trim();
  if (!cleanKey || typeof mediaService.deleteMediaAsset !== 'function') return;
  try {
    await mediaService.deleteMediaAsset({ key: cleanKey });
  } catch {
    // لا يعطل إزالة الخط من القائمة في حال حذف الملف سابقاً
  }
}

// =============================================================================
// 3. إدارة إعدادات المنظومة (system_settings/*) ومكتبة الشعارات السحابية
// =============================================================================

function mergeSettingsIntoState(partial = {}) {
  const cur = appState.getState().settings || {};
  appState.updateSection('settings', {
    ...cur,
    ...partial,
    branding: { ...(cur.branding || {}), ...(partial.branding || {}) },
    emergency: { ...(cur.emergency || {}), ...(partial.emergency || {}) },
    ads: { ...(cur.ads || {}), ...(partial.ads || {}) },
    domains: { ...(cur.domains || {}), ...(partial.domains || {}) },
    push: { ...(cur.push || {}), ...(partial.push || {}) },
    systemFlags: { ...(cur.systemFlags || {}), ...(partial.systemFlags || {}) },
    templatesPolicy: {
      ...(cur.templatesPolicy || { cloudOnly: false, hiddenBuiltinIds: [] }),
      ...(partial.templatesPolicy || {}),
    },
  });
}

async function readSettingDocSafe(docId) {
  try {
    const snap = await fb.getDoc(fb.doc(fb.db, SETTINGS_COLLECTION, docId));
    return snap.exists() ? snap.data() || {} : {};
  } catch {
    return {};
  }
}

/**
 * تحميل جميع وثائق إعدادات النظام السحابية دفعة واحدة بالتوازي.
 */
export async function loadAllSystemSettings() {
  const [branding, sectionsDoc, fontsDoc, publicSite, ads, emergency] = await Promise.all([
    readSettingDocSafe('branding'),
    readSettingDocSafe('sections'),
    readSettingDocSafe('fonts'),
    readSettingDocSafe('public_site'),
    readSettingDocSafe('ads'),
    readSettingDocSafe('emergency'),
  ]);

  const rawSections =
    Array.isArray(sectionsDoc.items) && sectionsDoc.items.length > 0
      ? sectionsDoc.items
      : Array.isArray(sectionsDoc.sections) && sectionsDoc.sections.length > 0
      ? sectionsDoc.sections
      : constants.DEFAULT_SECTIONS || [];

  const sections = rawSections
    .map((sec, idx) => normalizeSectionItem(sec, idx))
    .filter(Boolean)
    .sort((a, b) => a.order - b.order);

  const suggestedSources =
    Array.isArray(sectionsDoc.suggestedSources) && sectionsDoc.suggestedSources.length > 0
      ? sectionsDoc.suggestedSources
      : constants.DEFAULT_SUGGESTED_SOURCES || [];

  const fonts = Array.isArray(fontsDoc.items) ? fontsDoc.items : [];
  const studioLogos = normalizeCloudLogosList(branding.studioLogos);

  const templatesPolicy = {
    cloudOnly: Boolean(publicSite.templatesPolicy?.cloudOnly),
    hiddenBuiltinIds: Array.isArray(publicSite.templatesPolicy?.hiddenBuiltinIds)
      ? publicSite.templatesPolicy.hiddenBuiltinIds.map(String)
      : [],
  };

  const normalized = {
    branding: {
      studioName: String(branding.studioName || constants.ORG_INFO?.studioName || 'استوديو حجرية برس'),
      logoMode: branding.logoMode === 'horizontal' ? 'horizontal' : 'square',
      squareLogoUrl: String(branding.squareLogoUrl || './assets/icons/studio-icon.svg'),
      horizontalLogoUrl: String(branding.horizontalLogoUrl || ''),
      publicLogoUrl: String(branding.publicLogoUrl || branding.siteLogoUrl || ''),
      publicBrandName: String(
        branding.publicBrandName || constants.ORG_INFO?.defaultAuthorName || 'حجرية برس'
      ),
      templateBrandTagline: String(branding.templateBrandTagline || ''),
      studioLogos,
    },
    sections: sections.length > 0 ? sections : constants.DEFAULT_SECTIONS || [],
    suggestedSources,
    fonts,
    emergency: {
      active: Boolean(emergency.active),
      themeId: String(emergency.themeId || 'crimson-alert'),
      title: String(emergency.title || 'حالة طوارئ تحريرية'),
      message: String(emergency.message || ''),
    },
    ads: {
      enabled: Boolean(ads.enabled),
      headerSlotEnabled: Boolean(ads.headerSlotEnabled),
      articleSlotEnabled: Boolean(ads.articleSlotEnabled),
      sponsorBadgeText: String(ads.sponsorBadgeText || 'محتوى إعلاني'),
      contactWhatsApp: String(ads.contactWhatsApp || ''),
    },
    domains: {
      publicOrigin: String(
        publicSite.publicOrigin ||
          constants.ORG_INFO?.publicOrigin ||
          'https://hujariyapress.rawi-ye.com'
      ),
      studioOrigin: String(
        publicSite.studioOrigin ||
          (typeof window !== 'undefined' ? window.location.origin : '')
      ),
    },
    push: {
      vapidPublicKey: String(publicSite.vapidPublicKey || ''),
    },
    systemFlags: {
      secretChatEnabled: publicSite.secretChatEnabled !== false,
      maintenanceMode: Boolean(publicSite.maintenanceMode),
    },
    templatesPolicy,
  };

  mergeSettingsIntoState(normalized);
  injectCustomFontsIntoDocument(fonts);
  return normalized;
}

/**
 * حفظ وثيقة إعدادات في `system_settings/{docId}` مع التحقق من وجود `setDoc`.
 */
async function writeSettingDoc(docId, data) {
  if (typeof fb.setDoc !== 'function') {
    throw new Error('دالة setDoc غير متوفرة في تهيئة Firebase.');
  }
  const actor = getActorInfo();
  await fb.setDoc(
    fb.doc(fb.db, SETTINGS_COLLECTION, docId),
    {
      ...data,
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      updatedAt: fb.serverTimestamp(),
    },
    { merge: true }
  );
}

/**
 * قراءة مكتبة الشعارات السحابية المسماة (متاحة لجميع الكادر للاختيار بالاسم).
 */
export async function loadCloudLogos({ forceRefresh = false } = {}) {
  const cached = appState.getState().settings?.branding?.studioLogos;
  if (!forceRefresh && Array.isArray(cached) && cached.length > 0) {
    return cached;
  }

  const brandingDoc = await readSettingDocSafe('branding');
  const logos = normalizeCloudLogosList(brandingDoc.studioLogos);
  mergeSettingsIntoState({ branding: { studioLogos: logos } });
  return logos;
}

/**
 * إضافة شعار جديد وتسميته وحفظه سحابياً (برفع ملف PNG شفاف إلى R2 أو برابط مباشر).
 */
export async function addCloudLogo({ name = '', file = null, url = '' } = {}) {
  const st = appState.getState();
  if (!canCurrentUserManageLogos(st)) {
    throw new Error('إضافة الشعارات السحابية محصورة بالمطور والإدارة العليا.');
  }

  const cleanName = String(name || '').trim().slice(0, 60);
  if (cleanName.length < 2) {
    throw new Error('اكتب اسماً واضحاً للشعار (حرفين على الأقل).');
  }

  const brandingDoc = await readSettingDocSafe('branding');
  const currentLogos = normalizeCloudLogosList(brandingDoc.studioLogos);
  if (currentLogos.some((l) => l.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error('يوجد شعار محفوظ بنفس هذا الاسم مسبقاً؛ اختر اسماً مختلفاً.');
  }

  let finalUrl = String(url || '').trim();
  let finalKey = '';

  if (file instanceof Blob) {
    const uploaded = await uploadSystemImageFile(file, {
      folder: 'branding/logos',
      preserveAlpha: true,
      maxSide: 1024,
    });
    finalUrl = String(uploaded?.url || '').trim();
    finalKey = String(uploaded?.key || '').trim();
  } else if (!/^https?:\/\//i.test(finalUrl)) {
    throw new Error('اختر ملف شعار من جهازك أو الصق رابطاً يبدأ بـ https://.');
  }

  if (!finalUrl) {
    throw new Error('تعذّر الحصول على رابط دائم للشعار المرفوع.');
  }

  const newLogo = {
    id: `logo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: cleanName,
    url: finalUrl,
    key: finalKey,
    createdAtMs: Date.now(),
  };

  const nextLogos = [newLogo, ...currentLogos];

  try {
    await writeSettingDoc('branding', { studioLogos: nextLogos });
  } catch (err) {
    const code = String(err?.code || '');
    if (code.includes('permission-denied')) {
      throw new Error('حفظ الشعارات السحابية يتطلب صلاحية مطور المنصة في قواعد Firestore.');
    }
    throw err;
  }

  mergeSettingsIntoState({ branding: { studioLogos: nextLogos } });
  return { ok: true, logo: newLogo, logos: nextLogos };
}

/**
 * حذف شعار من المكتبة السحابية مع تنظيف ملفه في R2 إن وُجد.
 */
export async function deleteCloudLogo(logoId) {
  const st = appState.getState();
  if (!canCurrentUserManageLogos(st)) {
    throw new Error('حذف الشعارات السحابية محصور بالمطور والإدارة العليا.');
  }

  const cleanId = String(logoId || '').trim();
  if (!cleanId) throw new Error('معرّف الشعار غير صالح.');

  const brandingDoc = await readSettingDocSafe('branding');
  const currentLogos = normalizeCloudLogosList(brandingDoc.studioLogos);
  const target = currentLogos.find((l) => l.id === cleanId);
  const nextLogos = currentLogos.filter((l) => l.id !== cleanId);

  try {
    await writeSettingDoc('branding', { studioLogos: nextLogos });
  } catch (err) {
    const code = String(err?.code || '');
    if (code.includes('permission-denied')) {
      throw new Error('حذف الشعارات السحابية يتطلب صلاحية مطور المنصة في قواعد Firestore.');
    }
    throw err;
  }

  if (target?.key && typeof mediaService.deleteMediaAsset === 'function') {
    try {
      await mediaService.deleteMediaAsset({ key: target.key });
    } catch {
      // لا يعطل الحذف من القائمة السحابية
    }
  }

  mergeSettingsIntoState({ branding: { studioLogos: nextLogos } });
  return { ok: true, logos: nextLogos };
}

export async function saveBrandingSettings(input = {}) {
  if (!appState.isDeveloper()) {
    throw new Error('تعديل هوية الاستوديو والموقع العام محصور بمطور المنصة.');
  }

  const clean = {
    studioName: String(input.studioName || 'استوديو حجرية برس').trim().slice(0, 80),
    logoMode: input.logoMode === 'horizontal' ? 'horizontal' : 'square',
    squareLogoUrl: String(input.squareLogoUrl || '').trim(),
    horizontalLogoUrl: String(input.horizontalLogoUrl || '').trim(),
    publicLogoUrl: String(input.publicLogoUrl || '').trim(),
    siteLogoUrl: String(input.publicLogoUrl || '').trim(),
    publicBrandName: String(input.publicBrandName || 'حجرية برس').trim().slice(0, 60),
    templateBrandName: String(input.publicBrandName || 'حجرية برس').trim().slice(0, 60),
    templateBrandTagline: String(input.templateBrandTagline || '').trim().slice(0, 80),
  };

  await writeSettingDoc('branding', clean);
  mergeSettingsIntoState({ branding: clean });
  return { ok: true, branding: clean };
}

/**
 * حفظ إعدادات الأقسام والفروع بشكل مستقل ومباشر:
 * - الإدارة (المطور / مدير التحرير / صاحب صلاحية canManageSections): إنشاء وتعديل.
 * - الحذف (حذف قسم قائم أو تقليص فروع قائمة): محصور بمطور المنصة فقط.
 */
export async function saveSectionsSettings(sectionsList = []) {
  const st = appState.getState();
  if (!canCurrentUserManageSections(st)) {
    throw new Error('إدارة الأقسام والفروع محصورة بالإدارة المخوّلة ومطور المنصة.');
  }

  const canDelete = canCurrentUserDeleteSections(st);
  const existingSections = Array.isArray(st.settings?.sections)
    ? st.settings.sections
    : [];
  const existingById = new Map(existingSections.map((s) => [s.id, s]));

  const cleaned = [];
  const seen = new Set();
  for (let i = 0; i < sectionsList.length; i += 1) {
    const raw = sectionsList[i] || {};
    const prev = raw.id ? existingById.get(raw.id) : null;
    const normalized = normalizeSectionItem(
      {
        ...raw,
        subcategories:
          raw.subcategories !== undefined
            ? raw.subcategories
            : prev?.subcategories,
        order: i,
      },
      i
    );
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    cleaned.push(normalized);
  }

  if (cleaned.length === 0) {
    throw new Error('يجب الإبقاء على قسم واحد على الأقل داخل قائمة الأقسام.');
  }

  // حماية صارمة: منع حذف أي قسم أو تصنيف فرعي إلا من حساب المطور فقط
  if (!canDelete && existingSections.length > 0) {
    const nextIds = new Set(cleaned.map((s) => s.id));
    const removedSection = existingSections.find((s) => s.id && !nextIds.has(s.id));
    if (removedSection) {
      throw new Error(
        `حذف الأقسام محصور بمطور المنصة فقط؛ لا يمكن حذف القسم «${removedSection.name}».`
      );
    }

    for (const nextSec of cleaned) {
      const prevSec = existingById.get(nextSec.id);
      if (!prevSec) continue;
      const prevSubs = Array.isArray(prevSec.subcategories) ? prevSec.subcategories : [];
      if (nextSec.subcategories.length < prevSubs.length) {
        throw new Error(
          `حذف التصنيفات الفرعية محصور بمطور المنصة فقط؛ يمكنك إضافة أو تعديل فروع «${nextSec.name}».`
        );
      }
    }
  }

  // الحفظ في الحقلين (items + sections) لضمان التوافق التام بين auth.js ومركز المطور والموقع العام
  await writeSettingDoc('sections', { items: cleaned, sections: cleaned });
  mergeSettingsIntoState({ sections: cleaned });
  return { ok: true, sections: cleaned };
}

export async function saveFontsSettings(fontsList = []) {
  if (!appState.isDeveloper()) {
    throw new Error('إدارة الخطوط العربية المخصّصة محصورة بمطور المنصة.');
  }

  const cleaned = [];
  const seen = new Set();
  for (const item of fontsList) {
    if (!item) continue;
    const url = String(item.url || '').trim();
    const rawName = String(item.name || item.family || '').trim();
    if (!url || (!rawName && !item.label)) continue;

    const safeName = buildSafeFontFamilyName(rawName, item.label || url);
    const dedupeKey = `${safeName.toLowerCase()}|${url.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const detected = detectFontFormatInfo(url);
    cleaned.push({
      id: String(item.id || `fnt_${Date.now().toString(36)}_${cleaned.length}`),
      name: safeName,
      family: safeName,
      label: String(item.label || rawName || safeName).trim().slice(0, 64),
      url,
      key: String(item.key || '').trim(),
      format: String(item.format || detected.format || '').trim(),
      ext: String(item.ext || detected.ext || '').trim(),
      source: item.source === 'r2' || Boolean(item.key) ? 'r2' : 'link',
      size: Number(item.size || 0) || 0,
    });
  }

  await writeSettingDoc('fonts', { items: cleaned });
  mergeSettingsIntoState({ fonts: cleaned });
  injectCustomFontsIntoDocument(cleaned);
  return { ok: true, fonts: cleaned };
}

export function injectCustomFontsIntoDocument(fontsList = []) {
  if (typeof document === 'undefined' || !Array.isArray(fontsList)) return;
  for (const f of fontsList) {
    if (!f?.url || !f?.name) continue;
    const family = String(f.family || f.name).replace(/["'`;\\{}]/g, '').trim();
    if (!family) continue;

    const linkId = buildFontElementId({ id: f.id, name: family, url: f.url });
    if (!document.getElementById(linkId)) {
      if (/\.css($|\?)|fonts\.googleapis\.com/i.test(f.url)) {
        const link = document.createElement('link');
        link.id = linkId;
        link.rel = 'stylesheet';
        link.href = f.url;
        document.head.appendChild(link);
      } else {
        const fmt = f.format || detectFontFormatInfo(f.url).format;
        const srcRule = fmt
          ? `url("${f.url}") format("${fmt}")`
          : `url("${f.url}")`;
        const style = document.createElement('style');
        style.id = linkId;
        style.textContent = `@font-face { font-family: "${family}"; src: ${srcRule}; font-weight: 100 900; font-style: normal; font-display: swap; }`;
        document.head.appendChild(style);
      }
    }

    if (document.fonts && typeof document.fonts.load === 'function') {
      document.fonts.load(`700 28px "${family}"`, 'حجرية برس').catch(() => {});
    }
  }
}

/**
 * التأكد من جاهزية خط معيّن في ذاكرة المتصفح قبل الرسم الفعلي على Canvas.
 */
export async function ensureFontLoaded(familyName = '') {
  const clean = String(familyName || '').replace(/["'`;\\{}]/g, '').trim();
  if (!clean || clean === 'system-arabic') return true;

  const fontsList = appState.getState().settings?.fonts || [];
  if (fontsList.length > 0) {
    injectCustomFontsIntoDocument(fontsList);
  }

  if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') {
    return true;
  }

  try {
    await Promise.race([
      Promise.all([
        document.fonts.load(`400 28px "${clean}"`, 'حجرية برس'),
        document.fonts.load(`700 28px "${clean}"`, 'حجرية برس'),
        document.fonts.load(`800 28px "${clean}"`, 'حجرية برس'),
      ]),
      new Promise((resolve) => window.setTimeout(resolve, 1800)),
    ]);
  } catch {
    // عدم تعطيل الرسم عند تأخر خط خارجي
  }

  return true;
}

export async function saveEmergencySettings(input = {}) {
  const st = appState.getState();
  if (!appState.isDeveloper(st) && !appState.isAdmin(st) && !appState.hasPermission('canManageBreaking', st)) {
    throw new Error('لا تملك صلاحية التحكم في وضع الطوارئ التحريرية.');
  }

  const clean = {
    active: Boolean(input.active),
    themeId: String(input.themeId || 'crimson-alert'),
    title: String(input.title || 'حالة طوارئ تحريرية').trim().slice(0, 100),
    message: String(input.message || '').trim().slice(0, 260),
  };

  await writeSettingDoc('emergency', clean);
  mergeSettingsIntoState({ emergency: clean });
  if (typeof appState.applyEmergencyToDom === 'function') {
    appState.applyEmergencyToDom(clean);
  }
  return { ok: true, emergency: clean };
}

export async function saveAdsSettings(input = {}) {
  const st = appState.getState();
  if (!appState.isDeveloper(st) && !appState.isAdmin(st) && !appState.hasPermission('canManageAds', st)) {
    throw new Error('لا تملك صلاحية تعديل إعدادات الإعلانات والرعاية.');
  }

  const clean = {
    enabled: Boolean(input.enabled),
    headerSlotEnabled: Boolean(input.headerSlotEnabled),
    articleSlotEnabled: Boolean(input.articleSlotEnabled),
    sponsorBadgeText: String(input.sponsorBadgeText || 'محتوى إعلاني').trim().slice(0, 48),
    contactWhatsApp: String(input.contactWhatsApp || '').trim().slice(0, 120),
  };

  await writeSettingDoc('ads', clean);
  mergeSettingsIntoState({ ads: clean });
  return { ok: true, ads: clean };
}

export async function savePublicSiteAndFlags(input = {}) {
  if (!appState.isDeveloper()) {
    throw new Error('تعديل إعدادات المنظومة ومكتبة القوالب محصور بمطور المنصة.');
  }

  const cur = appState.getState().settings || {};
  const nextPolicy = {
    cloudOnly: Boolean(
      input.templatesPolicy?.cloudOnly ?? cur.templatesPolicy?.cloudOnly ?? false
    ),
    hiddenBuiltinIds: Array.isArray(input.templatesPolicy?.hiddenBuiltinIds)
      ? Array.from(new Set(input.templatesPolicy.hiddenBuiltinIds.map(String)))
      : Array.isArray(cur.templatesPolicy?.hiddenBuiltinIds)
      ? cur.templatesPolicy.hiddenBuiltinIds
      : [],
  };

  const payload = {
    publicOrigin: String(
      input.publicOrigin ??
        cur.domains?.publicOrigin ??
        constants.ORG_INFO?.publicOrigin ??
        'https://hujariyapress.rawi-ye.com'
    )
      .trim()
      .replace(/\/+$/, ''),
    studioOrigin: String(
      input.studioOrigin ??
        cur.domains?.studioOrigin ??
        (typeof window !== 'undefined' ? window.location.origin : '')
    )
      .trim()
      .replace(/\/+$/, ''),
    vapidPublicKey: String(input.vapidPublicKey ?? cur.push?.vapidPublicKey ?? '').trim(),
    secretChatEnabled:
      input.secretChatEnabled !== undefined
        ? Boolean(input.secretChatEnabled)
        : cur.systemFlags?.secretChatEnabled !== false,
    maintenanceMode:
      input.maintenanceMode !== undefined
        ? Boolean(input.maintenanceMode)
        : Boolean(cur.systemFlags?.maintenanceMode),
    templatesPolicy: nextPolicy,
  };

  await writeSettingDoc('public_site', payload);

  mergeSettingsIntoState({
    domains: {
      publicOrigin: payload.publicOrigin,
      studioOrigin: payload.studioOrigin,
    },
    push: {
      vapidPublicKey: payload.vapidPublicKey,
    },
    systemFlags: {
      secretChatEnabled: payload.secretChatEnabled,
      maintenanceMode: payload.maintenanceMode,
    },
    templatesPolicy: nextPolicy,
  });

  return { ok: true, data: payload };
}

/**
 * قراءة سياسة مكتبة القوالب (تُستخدم داخل templates-service.js لفلترة القوالب الافتراضية).
 */
export async function fetchTemplatesPolicy() {
  const cached = appState.getState().settings?.templatesPolicy;
  if (cached && Array.isArray(cached.hiddenBuiltinIds)) {
    return cached;
  }

  const docData = await readSettingDocSafe('public_site');
  const policy = {
    cloudOnly: Boolean(docData.templatesPolicy?.cloudOnly),
    hiddenBuiltinIds: Array.isArray(docData.templatesPolicy?.hiddenBuiltinIds)
      ? docData.templatesPolicy.hiddenBuiltinIds.map(String)
      : [],
  };
  mergeSettingsIntoState({ templatesPolicy: policy });
  return policy;
}

// =============================================================================
// 4. حسابي والأمان (تعديل الملف الشخصي + رمز PIN مشفّر + البصمة + أجهزتي)
// =============================================================================

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateRandomHex(lenBytes = 12) {
  const arr = new Uint8Array(lenBytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * تحديث الحقول الآمنة لملفي الشخصي فقط (متوافق حرفياً مع قائمة hasOnly في قواعد Firestore).
 */
export async function updateMyPersonalProfile(patch = {}) {
  const state = appState.getState();
  const actor = getActorInfo(state);
  const currentStaff = state.auth?.staff || {};
  if (!actor.uid) throw new Error('يجب تسجيل الدخول أولاً.');

  const updateData = {
    updatedAt: fb.serverTimestamp(),
  };

  if (typeof patch.displayName === 'string') {
    const clean = patch.displayName.trim();
    if (clean.length < 2) throw new Error('الاسم يجب أن يتكوّن من حرفين على الأقل.');
    updateData.displayName = clean.slice(0, 80);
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
  if (typeof patch.photoUrl === 'string') {
    updateData.photoUrl = patch.photoUrl.trim();
  }

  await fb.updateDoc(fb.doc(fb.db, STAFF_COLLECTION, actor.uid), updateData);

  if (currentStaff.publicWriterEnabled) {
    try {
      await fb.updateDoc(fb.doc(fb.db, PUBLIC_WRITERS_COLLECTION, actor.uid), {
        displayName: updateData.displayName || currentStaff.displayName || actor.name,
        jobTitle: updateData.jobTitle ?? currentStaff.jobTitle ?? '',
        bio: updateData.bio ?? currentStaff.bio ?? '',
        photoUrl: updateData.photoUrl ?? currentStaff.photoUrl ?? '',
        updatedAt: fb.serverTimestamp(),
      });
    } catch {
      // لا يعطل تحديث الملف الأساسي
    }
  }

  appState.updateSection('auth', {
    staff: {
      ...currentStaff,
      ...updateData,
    },
  });

  return { ok: true };
}

export async function setMySecurityPin(rawPin) {
  const pin = String(rawPin || '').trim();
  if (!/^\d{4,6}$/.test(pin)) {
    throw new Error('رمز القفل (PIN) يجب أن يتكوّن من 4 إلى 6 أرقام فقط.');
  }

  const state = appState.getState();
  const actor = getActorInfo(state);
  if (!actor.uid) throw new Error('يجب تسجيل الدخول أولاً.');

  const salt = generateRandomHex(12);
  const hash = await sha256Hex(`${salt}:${pin}:${actor.uid}`);

  await fb.updateDoc(fb.doc(fb.db, STAFF_COLLECTION, actor.uid), {
    pinHash: hash,
    pinSalt: salt,
    updatedAt: fb.serverTimestamp(),
  });

  appState.updateSection('auth', {
    staff: {
      ...(state.auth?.staff || {}),
      pinHash: hash,
      pinSalt: salt,
    },
  });

  return { ok: true };
}

export async function removeMySecurityPin() {
  const state = appState.getState();
  const actor = getActorInfo(state);
  if (!actor.uid) throw new Error('يجب تسجيل الدخول أولاً.');

  await fb.updateDoc(fb.doc(fb.db, STAFF_COLLECTION, actor.uid), {
    pinHash: '',
    pinSalt: '',
    updatedAt: fb.serverTimestamp(),
  });

  appState.updateSection('auth', {
    staff: {
      ...(state.auth?.staff || {}),
      pinHash: '',
      pinSalt: '',
    },
  });

  return { ok: true };
}

export async function setMyPasskeyPreference(enabled, meta = null) {
  const state = appState.getState();
  const actor = getActorInfo(state);
  if (!actor.uid) throw new Error('يجب تسجيل الدخول أولاً.');

  const payload = {
    passkeyEnabled: Boolean(enabled),
    passkeyMeta: enabled
      ? meta || {
          device: typeof navigator !== 'undefined' ? navigator.platform || 'جهاز محمول' : 'جهاز',
          enabledAt: Date.now(),
        }
      : null,
    updatedAt: fb.serverTimestamp(),
  };

  await fb.updateDoc(fb.doc(fb.db, STAFF_COLLECTION, actor.uid), payload);

  appState.updateSection('auth', {
    staff: {
      ...(state.auth?.staff || {}),
      ...payload,
    },
  });

  return { ok: true, enabled: Boolean(enabled) };
}

export async function revokeMyOwnSession(sessionId) {
  const actor = getActorInfo();
  const sid = String(sessionId || '').trim();
  if (!actor.uid || !sid) throw new Error('معرّف الجلسة غير صالح.');
  await fb.deleteDoc(fb.doc(fb.db, STAFF_COLLECTION, actor.uid, 'sessions', sid));
  return { ok: true };
}

// =============================================================================
// 5. دفتر الملاحظات الشخصي السحابي (staff/{uid}/notes)
// =============================================================================

function normalizeNoteRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  const updatedAt = normalizeToDate(data.updatedAt) || createdAt;
  return {
    id: String(id || data.id || ''),
    title: String(data.title || '').trim(),
    content: String(data.content || ''),
    color: NOTE_COLORS.some((c) => c.id === data.color) ? data.color : 'rose',
    isPinned: Boolean(data.isPinned),
    tags: Array.isArray(data.tags) ? data.tags.map(String).filter(Boolean) : [],
    createdAt,
    updatedAt,
    updatedAtMs: updatedAt ? updatedAt.getTime() : Date.now(),
  };
}

export function subscribeMyNotes({ onData, onError, maxItems = 120 } = {}) {
  const myUid = getActorInfo().uid;
  if (!myUid) {
    if (typeof onData === 'function') onData([]);
    return () => {};
  }

  const subCol = fb.collection(fb.db, STAFF_COLLECTION, myUid, 'notes');
  let closed = false;

  const unsub = fb.onSnapshot(
    fb.query(subCol, fb.limit(maxItems)),
    (snap) => {
      if (closed) return;
      const list = snap.docs
        .map((d) => normalizeNoteRecord(d.id, d.data()))
        .sort((a, b) => {
          if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
          return b.updatedAtMs - a.updatedAtMs;
        });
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

export async function saveMyNote(input = {}, { noteId = '' } = {}) {
  const myUid = getActorInfo().uid;
  if (!myUid) throw new Error('يجب تسجيل الدخول لحفظ الملاحظة سحابياً.');

  const title = String(input.title || '').trim().slice(0, 120);
  const content = String(input.content || '').trim().slice(0, 8000);
  if (!title && !content) {
    throw new Error('اكتب عنواناً أو محتوى للملاحظة قبل الحفظ.');
  }

  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
    : String(input.tags || '')
        .split(/[،,#]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8);

  const payload = {
    title: title || content.slice(0, 40),
    content,
    color: NOTE_COLORS.some((c) => c.id === input.color) ? input.color : 'rose',
    isPinned: Boolean(input.isPinned),
    tags,
    updatedAt: fb.serverTimestamp(),
  };

  if (noteId) {
    await fb.updateDoc(fb.doc(fb.db, STAFF_COLLECTION, myUid, 'notes', noteId), payload);
    return { ok: true, id: noteId };
  }

  payload.createdAt = fb.serverTimestamp();
  const ref = await fb.addDoc(fb.collection(fb.db, STAFF_COLLECTION, myUid, 'notes'), payload);
  return { ok: true, id: ref.id };
}

export async function toggleMyNotePin(noteId, isPinned) {
  const myUid = getActorInfo().uid;
  if (!myUid || !noteId) return;
  await fb.updateDoc(fb.doc(fb.db, STAFF_COLLECTION, myUid, 'notes', noteId), {
    isPinned: Boolean(isPinned),
    updatedAt: fb.serverTimestamp(),
  });
}

export async function deleteMyNote(noteId) {
  const myUid = getActorInfo().uid;
  if (!myUid || !noteId) throw new Error('معرّف الملاحظة غير صالح.');
  await fb.deleteDoc(fb.doc(fb.db, STAFF_COLLECTION, myUid, 'notes', noteId));
  return { ok: true };
}

// =============================================================================
// 6. مركز الدعم الفني وتذاكر الأعطال (support_tickets + replies)
// =============================================================================

function normalizeTicketRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  const updatedAt = normalizeToDate(data.updatedAt) || createdAt;
  const lastReplyAt = normalizeToDate(data.lastReplyAt) || updatedAt;

  return {
    id: String(id || data.id || ''),
    subject: String(data.subject || 'تذكرة دعم فني').trim(),
    category: String(data.category || 'bug'),
    priority: ['normal', 'high', 'critical'].includes(data.priority) ? data.priority : 'normal',
    description: String(data.description || '').trim(),
    deviceInfo: String(data.deviceInfo || '').trim(),
    status: SUPPORT_STATUS_META[data.status] ? data.status : 'open',
    createdBy: String(data.createdBy || ''),
    createdByName: String(data.createdByName || 'عضو كادر').trim(),
    createdAt,
    updatedAt,
    lastReplyAt,
    sortMs: lastReplyAt ? lastReplyAt.getTime() : 0,
  };
}

function normalizeReplyRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  return {
    id: String(id || ''),
    body: String(data.body || '').trim(),
    senderUid: String(data.senderUid || ''),
    senderName: String(data.senderName || 'عضو كادر').trim(),
    isDeveloperReply: Boolean(data.isDeveloperReply),
    createdAt,
    createdAtMs: createdAt ? createdAt.getTime() : Date.now(),
  };
}

export function subscribeSupportTickets({ onData, onError, maxItems = 80 } = {}) {
  const state = appState.getState();
  const myUid = getActorInfo(state).uid;
  const isDev = appState.isDeveloper(state);
  if (!myUid) {
    if (typeof onData === 'function') onData([]);
    return () => {};
  }

  const colRef = fb.collection(fb.db, SUPPORT_COLLECTION);
  const q =
    isDev || typeof fb.where !== 'function'
      ? fb.query(colRef, fb.limit(maxItems))
      : fb.query(colRef, fb.where('createdBy', '==', myUid), fb.limit(maxItems));

  let closed = false;
  const unsub = fb.onSnapshot(
    q,
    (snap) => {
      if (closed) return;
      const list = snap.docs
        .map((d) => normalizeTicketRecord(d.id, d.data()))
        .sort((a, b) => b.sortMs - a.sortMs);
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

export function subscribeSupportReplies(ticketId, { onData, onError } = {}) {
  const tid = String(ticketId || '').trim();
  if (!tid) return () => {};

  const subCol = fb.collection(fb.db, SUPPORT_COLLECTION, tid, 'replies');
  let closed = false;
  const unsub = fb.onSnapshot(
    fb.query(subCol, fb.limit(120)),
    (snap) => {
      if (closed) return;
      const list = snap.docs
        .map((d) => normalizeReplyRecord(d.id, d.data()))
        .sort((a, b) => a.createdAtMs - b.createdAtMs);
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

export async function createSupportTicket(input = {}) {
  const actor = getActorInfo();
  if (!actor.uid) throw new Error('يجب تسجيل الدخول لإرسال تذكرة دعم.');

  const subject = String(input.subject || '').trim();
  const description = String(input.description || '').trim();
  if (subject.length < 3) throw new Error('اكتب عنواناً مختصراً للمشكلة (3 أحرف على الأقل).');
  if (description.length < 6) throw new Error('اشرح المشكلة أو الاقتراح بوضوح.');

  const deviceInfo =
    typeof navigator !== 'undefined'
      ? `${navigator.platform || ''} • ${window.innerWidth}×${window.innerHeight}`
      : '';

  const ref = await fb.addDoc(fb.collection(fb.db, SUPPORT_COLLECTION), {
    subject: subject.slice(0, 140),
    category: String(input.category || 'bug'),
    priority: ['normal', 'high', 'critical'].includes(input.priority) ? input.priority : 'normal',
    description: description.slice(0, 2500),
    deviceInfo: deviceInfo.slice(0, 120),
    status: 'open',
    createdBy: actor.uid,
    createdByName: actor.name,
    createdAt: fb.serverTimestamp(),
    updatedAt: fb.serverTimestamp(),
    lastReplyAt: fb.serverTimestamp(),
  });

  return { ok: true, id: ref.id };
}

export async function addSupportTicketReply(ticketId, bodyText) {
  const state = appState.getState();
  const actor = getActorInfo(state);
  const tid = String(ticketId || '').trim();
  const body = String(bodyText || '').trim();
  if (!tid) throw new Error('معرّف التذكرة غير صالح.');
  if (!body) throw new Error('اكتب الرد قبل الإرسال.');

  const isDev = appState.isDeveloper(state);

  await fb.addDoc(fb.collection(fb.db, SUPPORT_COLLECTION, tid, 'replies'), {
    body: body.slice(0, 2000),
    senderUid: actor.uid,
    senderName: actor.name,
    isDeveloperReply: isDev,
    createdAt: fb.serverTimestamp(),
  });

  await fb.updateDoc(fb.doc(fb.db, SUPPORT_COLLECTION, tid), {
    status: isDev ? 'in_progress' : 'open',
    lastReplyAt: fb.serverTimestamp(),
    updatedAt: fb.serverTimestamp(),
  });

  return { ok: true };
}

export async function updateSupportTicketStatus(ticketId, nextStatus) {
  const tid = String(ticketId || '').trim();
  if (!tid || !SUPPORT_STATUS_META[nextStatus]) throw new Error('حالة التذكرة غير صالحة.');

  await fb.updateDoc(fb.doc(fb.db, SUPPORT_COLLECTION, tid), {
    status: nextStatus,
    updatedAt: fb.serverTimestamp(),
  });
  return { ok: true };
}

export async function deleteSupportTicket(ticketId) {
  if (!appState.isDeveloper()) {
    throw new Error('حذف تذاكر الدعم نهائياً محصور بمطور المنصة.');
  }
  await fb.deleteDoc(fb.doc(fb.db, SUPPORT_COLLECTION, String(ticketId || '').trim()));
  return { ok: true };
}

// =============================================================================
// 7. الإحصائيات والتقارير التحريرية (analytics_daily + تجميع حي من posts)
// =============================================================================

export async function loadEditorialAnalytics() {
  const state = appState.getState();
  const canView =
    appState.isAdmin(state) ||
    appState.isDeveloper(state) ||
    appState.hasPermission('canViewAnalytics', state);
  if (!canView) {
    throw new Error('لا تملك صلاحية الاطلاع على لوحة الإحصائيات والتقارير.');
  }

  const daily = [];
  try {
    const snap = await fb.getDocs(
      fb.query(fb.collection(fb.db, ANALYTICS_COLLECTION), fb.limit(30))
    );
    for (const d of snap.docs) {
      const raw = d.data() || {};
      daily.push({
        dayId: d.id,
        views: Number(raw.views || raw.pageViews || 0),
        uniqueVisitors: Number(raw.uniqueVisitors || raw.visitors || 0),
        postsPublished: Number(raw.postsPublished || 0),
      });
    }
    daily.sort((a, b) => a.dayId.localeCompare(b.dayId));
  } catch {
    // مجموعة الإحصائيات اليومية قد تكون فارغة قبل إطلاق الموقع العام
  }

  const postsSnap = await fb.getDocs(
    fb.query(fb.collection(fb.db, POSTS_COLLECTION), fb.limit(300))
  );

  const summary = {
    totalPosts: 0,
    published: 0,
    review: 0,
    draft: 0,
    scheduled: 0,
    breaking: 0,
    totalViews: 0,
    last7DaysPublished: 0,
  };

  const bySectionMap = new Map();
  const byAuthorMap = new Map();
  const nowMs = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  for (const d of postsSnap.docs) {
    const p = d.data() || {};
    summary.totalPosts += 1;

    const status = String(p.status || 'draft');
    if (status === 'published') summary.published += 1;
    else if (status === 'review') summary.review += 1;
    else if (status === 'scheduled') summary.scheduled += 1;
    else summary.draft += 1;

    if (p.isBreaking) summary.breaking += 1;
    const views = Number(p.views || p.viewsCount || 0);
    summary.totalViews += views;

    const pubDate = normalizeToDate(p.publishedAt) || normalizeToDate(p.createdAt);
    if (status === 'published' && pubDate && nowMs - pubDate.getTime() <= sevenDaysMs) {
      summary.last7DaysPublished += 1;
    }

    const secName = String(p.sectionName || p.sectionId || 'عام').trim();
    bySectionMap.set(secName, (bySectionMap.get(secName) || 0) + 1);

    const authorName = String(p.authorName || p.createdByName || 'محرر').trim();
    const curAuth = byAuthorMap.get(authorName) || { name: authorName, total: 0, published: 0 };
    curAuth.total += 1;
    if (status === 'published') curAuth.published += 1;
    byAuthorMap.set(authorName, curAuth);
  }

  const totalDailyViews = daily.reduce((acc, x) => acc + x.views, 0);
  if (totalDailyViews > summary.totalViews) {
    summary.totalViews = totalDailyViews;
  }

  const sectionsBreakdown = Array.from(bySectionMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const authorsBreakdown = Array.from(byAuthorMap.values())
    .sort((a, b) => b.published - a.published || b.total - a.total)
    .slice(0, 10);

  return {
    summary,
    daily,
    sectionsBreakdown,
    authorsBreakdown,
  };
}

// === END OF js/services/system-service.js ===
