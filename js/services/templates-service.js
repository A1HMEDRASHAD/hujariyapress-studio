// =============================================================================
// خدمة محرك القوالب ومونتاج الصور عالي الدقة — استوديو حجرية برس (Hujariya Press)
// حزمة القوالب المثبّتة + دمج قوالب Firestore + عقد JSON لاستيراد أكواد Gemini
// رسم حي على Canvas + تحكم كامل بالنص والصورة والإطار والخطوط + تحميل ومشاركة فورية
// =============================================================================

import { COLLECTIONS, ORG_INFO } from '../config/constants.js';
import {
  addDoc,
  collection,
  db,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from '../config/firebase-config.js';
import { getState } from '../core/state.js';

const TEMPLATES_COLLECTION = COLLECTIONS?.TEMPLATES || 'templates';
const USER_PINNED_TPL_KEY = 'hp_user_pinned_templates_v1';

// ذاكرة مؤقتة خفيفة للصور المفكوكة لتسريع السحب المباشر على شاشة الهاتف
const decodedImageCache = new Map();
const MAX_IMAGE_CACHE_SIZE = 16;

// =============================================================================
// 1. مواصفة الكود الخارجي القياسية (عقد JSON لإنشاء قوالب عبر Gemini)
// =============================================================================

export const TEMPLATE_SCHEMA_VERSION = '1.0';

/**
 * نص الأمر الجاهز للنسخ وإرساله إلى Gemini عند الرغبة في توليد كود قالب جديد للاستوديو.
 */
export const GEMINI_TEMPLATE_SPEC_PROMPT = `أريد منك تصميم قالب إخباري لاستوديو «حجرية برس» بصيغة JSON صالحة فقط (بدون أي شرح خارج كود JSON) وفق هذا العقد القياسي تماماً:
{
  "schemaVersion": "1.0",
  "name": "اسم القالب المختصر بالعربية",
  "category": "عاجل | بطاقة | تقرير | ميداني | بيان | إنفوجرافيك",
  "tags": ["عاجل", "الحجرية", "تصميم"],
  "description": "وصف موجز لاستخدام القالب",
  "isPinned": false,
  "width": 1080,
  "height": 1080,
  "thumbGradient": ["#e11d48", "#881337"],
  "theme": {
    "background": "#120c14",
    "backgroundEnd": "#28111c",
    "accent": "#e11d48",
    "accentSecondary": "#f43f5e",
    "textColor": "#ffffff",
    "subtitleColor": "#ffe4e6",
    "badgeBg": "#e11d48",
    "badgeText": "#ffffff"
  },
  "photo": {
    "mode": "full | top-card | circle | framed | none",
    "x": 0.0,
    "y": 0.0,
    "w": 1.0,
    "h": 1.0,
    "radius": 0,
    "borderWidth": 0,
    "borderColor": "#ffffff",
    "overlayOpacity": 0.72,
    "overlayStyle": "bottom-gradient | full-tint | top-bottom | none"
  },
  "badge": {
    "defaultText": "عاجل",
    "x": 0.92,
    "y": 0.08,
    "align": "right | center | left"
  },
  "headline": {
    "x": 0.92,
    "y": 0.68,
    "maxWidth": 0.84,
    "align": "right | center | left",
    "fontFamily": "Alexandria",
    "fontSize": 58,
    "lineHeight": 1.38,
    "maxLines": 4,
    "accentBar": true
  },
  "subtitle": {
    "defaultText": "حجرية برس — متابعة خاصة",
    "yOffset": 34,
    "fontSize": 28
  },
  "brandBar": {
    "visible": true,
    "position": "bottom | top",
    "style": "strip | pill | minimal"
  }
}
صمّم لي الآن قالباً بالمواصفات التالية: `;

// =============================================================================
// 2. الخطوط العربية المتاحة للمونتاج (مع دمج أي خطوط مرفوعة في إعدادات الاستوديو)
// =============================================================================

const BUILTIN_TEMPLATE_FONTS = Object.freeze([
  { id: 'Alexandria', label: 'الإسكندرية (عناوين قوية)', family: 'Alexandria, sans-serif' },
  { id: 'Almarai', label: 'المراعي (واضح وحديث)', family: 'Almarai, sans-serif' },
  { id: 'system-arabic', label: 'خط النظام الافتراضي', family: 'system-ui, -apple-system, sans-serif' },
]);

export function getAvailableTemplateFonts() {
  const customFonts = getState().settings?.fonts || [];
  const merged = [...BUILTIN_TEMPLATE_FONTS];

  for (const item of customFonts) {
    if (!item || !item.name) continue;
    const id = String(item.family || item.name).trim();
    if (!id || merged.some((f) => f.id === id)) continue;
    merged.push({
      id,
      label: String(item.label || item.name).trim(),
      family: `"${id}", Alexandria, Almarai, sans-serif`,
      url: item.url || '',
    });
  }

  return merged;
}

// =============================================================================
// 3. حزمة القوالب الأساسية المثبّتة من الإدارة (تعمل فوراً دون إنترنت أيضاً)
// =============================================================================

export const BUILTIN_TEMPLATES = Object.freeze([
  {
    id: 'tpl-breaking-crimson',
    schemaVersion: '1.0',
    source: 'builtin',
    name: 'عاجل — قرمزي',
    category: 'عاجل',
    tags: ['عاجل', 'خبر سريع', 'طارئ', 'هام', 'قرمزي', 'حجرية برس'],
    description: 'قالب الأخبار العاجلة الرسمي بشارة علوية بارزة وتدرّج سفلي لقراءة فورية.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#e11d48', '#881337'],
    theme: {
      background: '#190b12',
      backgroundEnd: '#4c0519',
      accent: '#e11d48',
      accentSecondary: '#fb7185',
      textColor: '#ffffff',
      subtitleColor: '#ffe4e6',
      badgeBg: '#e11d48',
      badgeText: '#ffffff',
    },
    photo: {
      mode: 'full',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      radius: 0,
      borderWidth: 0,
      borderColor: '#ffffff',
      overlayOpacity: 0.78,
      overlayStyle: 'bottom-gradient',
    },
    badge: {
      defaultText: 'عاجل',
      x: 0.92,
      y: 0.08,
      align: 'right',
    },
    headline: {
      x: 0.92,
      y: 0.65,
      maxWidth: 0.84,
      align: 'right',
      fontFamily: 'Alexandria',
      fontSize: 60,
      lineHeight: 1.38,
      maxLines: 4,
      accentBar: true,
    },
    subtitle: {
      defaultText: 'حجرية برس — متابعة عاجلة',
      yOffset: 30,
      fontSize: 28,
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'strip',
    },
  },
  {
    id: 'tpl-quote-portrait',
    schemaVersion: '1.0',
    source: 'builtin',
    name: 'بطاقة تصريح',
    category: 'بطاقة',
    tags: ['بطاقة', 'تصريح', 'اقتباس', 'شخصية', 'كارت', 'مقولة', 'بورتريه'],
    description: 'بطاقة شخصية نهارية قرمزية فاتحة بإطار صورة دائري أنيق لإبراز التصريحات والمقولات.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#f43f5e', '#be123c'],
    theme: {
      background: '#fff1f2',
      backgroundEnd: '#ffe4e6',
      accent: '#e11d48',
      accentSecondary: '#f43f5e',
      textColor: '#1e161d',
      subtitleColor: '#9f1239',
      badgeBg: '#e11d48',
      badgeText: '#ffffff',
    },
    photo: {
      mode: 'circle',
      x: 0.5,
      y: 0.25,
      w: 0.34,
      h: 0.34,
      radius: 999,
      borderWidth: 10,
      borderColor: '#ffffff',
      overlayOpacity: 0,
      overlayStyle: 'none',
    },
    badge: {
      defaultText: 'تصريح خاص',
      x: 0.5,
      y: 0.48,
      align: 'center',
    },
    headline: {
      x: 0.5,
      y: 0.58,
      maxWidth: 0.82,
      align: 'center',
      fontFamily: 'Alexandria',
      fontSize: 50,
      lineHeight: 1.44,
      maxLines: 4,
      accentBar: false,
    },
    subtitle: {
      defaultText: 'اسم المتحدث أو الصفة',
      yOffset: 30,
      fontSize: 28,
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'pill',
    },
  },
  {
    id: 'tpl-report-feature',
    schemaVersion: '1.0',
    source: 'builtin',
    name: 'غلاف تقرير خاص',
    category: 'تقرير',
    tags: ['تقرير', 'تحقيق', 'ملف', 'قضية', 'غلاف', 'مقال', 'قصة'],
    description: 'غلاف صحفي أنيق للتقارير والتحقيقات ببطاقة صورة علوية ومساحة نصية واضحة.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#334155', '#0f172a'],
    theme: {
      background: '#ffffff',
      backgroundEnd: '#fff1f2',
      accent: '#e11d48',
      accentSecondary: '#1e293b',
      textColor: '#1e161d',
      subtitleColor: '#64748b',
      badgeBg: '#1e161d',
      badgeText: '#ffffff',
    },
    photo: {
      mode: 'top-card',
      x: 0.05,
      y: 0.05,
      w: 0.9,
      h: 0.5,
      radius: 34,
      borderWidth: 0,
      borderColor: '#ffffff',
      overlayOpacity: 0.12,
      overlayStyle: 'bottom-gradient',
    },
    badge: {
      defaultText: 'تقرير خاص',
      x: 0.92,
      y: 0.59,
      align: 'right',
    },
    headline: {
      x: 0.92,
      y: 0.67,
      maxWidth: 0.84,
      align: 'right',
      fontFamily: 'Alexandria',
      fontSize: 50,
      lineHeight: 1.38,
      maxLines: 3,
      accentBar: true,
    },
    subtitle: {
      defaultText: 'حجرية برس — وحدة التقارير',
      yOffset: 24,
      fontSize: 26,
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'minimal',
    },
  },
  {
    id: 'tpl-field-pulse',
    schemaVersion: '1.0',
    source: 'builtin',
    name: 'نبض الميدان',
    category: 'ميداني',
    tags: ['ميداني', 'تغطية', 'الحجرية', 'تعز', 'التربة', 'صورة', 'خبر'],
    description: 'إطار ميداني بحدود قرمزية ناعمة يبرز الصورة الميدانية مع عنوان سفلي محكم.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#0f766e', '#115e59'],
    theme: {
      background: '#0f172a',
      backgroundEnd: '#1e293b',
      accent: '#f43f5e',
      accentSecondary: '#14b8a6',
      textColor: '#ffffff',
      subtitleColor: '#e2e8f0',
      badgeBg: '#0f766e',
      badgeText: '#ffffff',
    },
    photo: {
      mode: 'framed',
      x: 0.05,
      y: 0.05,
      w: 0.9,
      h: 0.9,
      radius: 38,
      borderWidth: 4,
      borderColor: 'rgba(255,255,255,0.28)',
      overlayOpacity: 0.74,
      overlayStyle: 'bottom-gradient',
    },
    badge: {
      defaultText: 'نبض الميدان',
      x: 0.88,
      y: 0.11,
      align: 'right',
    },
    headline: {
      x: 0.88,
      y: 0.65,
      maxWidth: 0.76,
      align: 'right',
      fontFamily: 'Alexandria',
      fontSize: 54,
      lineHeight: 1.4,
      maxLines: 3,
      accentBar: true,
    },
    subtitle: {
      defaultText: 'عدسة حجرية برس',
      yOffset: 26,
      fontSize: 26,
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'minimal',
    },
  },
  {
    id: 'tpl-official-statement',
    schemaVersion: '1.0',
    source: 'builtin',
    name: 'بيان وتنويه',
    category: 'بيان',
    tags: ['بيان', 'تنويه', 'تعميم', 'إعلان', 'بلاغ', 'رسمي', 'نعي', 'تهنئة'],
    description: 'قالب نصي فائق النظافة للبيانات والتنويهات العاجلة يعمل ببراعة حتى بدون صورة.',
    isPinned: false,
    adminPinned: false,
    width: 1080,
    height: 1080,
    thumbGradient: ['#fb7185', '#e11d48'],
    theme: {
      background: '#ffffff',
      backgroundEnd: '#ffe4e6',
      accent: '#e11d48',
      accentSecondary: '#f43f5e',
      textColor: '#1e161d',
      subtitleColor: '#6d5866',
      badgeBg: '#e11d48',
      badgeText: '#ffffff',
    },
    photo: {
      mode: 'none',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      radius: 0,
      borderWidth: 0,
      borderColor: '#ffffff',
      overlayOpacity: 0,
      overlayStyle: 'none',
    },
    badge: {
      defaultText: 'تنويه هام',
      x: 0.5,
      y: 0.18,
      align: 'center',
    },
    headline: {
      x: 0.5,
      y: 0.36,
      maxWidth: 0.8,
      align: 'center',
      fontFamily: 'Alexandria',
      fontSize: 58,
      lineHeight: 1.48,
      maxLines: 5,
      accentBar: false,
    },
    subtitle: {
      defaultText: 'مؤسسة حجرية برس الإعلامية',
      yOffset: 40,
      fontSize: 28,
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'strip',
    },
  },
  {
    id: 'tpl-stat-highlight',
    schemaVersion: '1.0',
    source: 'builtin',
    name: 'إنفوجرافيك رقمي',
    category: 'إنفوجرافيك',
    tags: ['إنفوجرافيك', 'أرقام', 'اقتصاد', 'أسعار', 'صرف', 'إحصائية', 'ملخص'],
    description: 'قالب داكن متباين يبرز العناوين الرقمية والاقتصادية والملخصات السريعة.',
    isPinned: false,
    adminPinned: false,
    width: 1080,
    height: 1080,
    thumbGradient: ['#be123c', '#1e161d'],
    theme: {
      background: '#1e161d',
      backgroundEnd: '#3b0a20',
      accent: '#f43f5e',
      accentSecondary: '#fbbf24',
      textColor: '#ffffff',
      subtitleColor: '#fecdd3',
      badgeBg: '#f43f5e',
      badgeText: '#ffffff',
    },
    photo: {
      mode: 'full',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      radius: 0,
      borderWidth: 0,
      borderColor: '#ffffff',
      overlayOpacity: 0.84,
      overlayStyle: 'full-tint',
    },
    badge: {
      defaultText: 'في أرقام',
      x: 0.5,
      y: 0.22,
      align: 'center',
    },
    headline: {
      x: 0.5,
      y: 0.42,
      maxWidth: 0.82,
      align: 'center',
      fontFamily: 'Alexandria',
      fontSize: 60,
      lineHeight: 1.42,
      maxLines: 4,
      accentBar: false,
    },
    subtitle: {
      defaultText: 'رصد حجرية برس الاقتصادي',
      yOffset: 34,
      fontSize: 28,
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'pill',
    },
  },
]);

// =============================================================================
// 4. إدارة التثبيت الإضافي الخاص بالمحرر + جلب القوالب المدمجة والسحابية
// =============================================================================

export function getUserPinnedTemplateIds() {
  try {
    const raw = window.localStorage.getItem(USER_PINNED_TPL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((id) => String(id)) : [];
  } catch {
    return [];
  }
}

export function toggleUserPinnedTemplate(templateId) {
  const id = String(templateId || '').trim();
  if (!id) return false;

  const current = new Set(getUserPinnedTemplateIds());
  let nowPinned = false;
  if (current.has(id)) {
    current.delete(id);
    nowPinned = false;
  } else {
    current.add(id);
    nowPinned = true;
  }

  try {
    window.localStorage.setItem(USER_PINNED_TPL_KEY, JSON.stringify(Array.from(current)));
  } catch {
    // تجاهل قيود التخزين
  }

  return nowPinned;
}

/**
 * فحص وتطبيع أي كود قالب JSON (سواء من Firestore أو ملصوق من Gemini) لضمان عمله بأمان.
 */
export function validateAndNormalizeTemplateJson(input) {
  let obj = input;

  if (typeof input === 'string') {
    const cleaned = input
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    if (!cleaned) {
      throw new Error('حقل كود القالب فارغ؛ الصق كود JSON صالحاً أولاً.');
    }

    try {
      obj = JSON.parse(cleaned);
    } catch (err) {
      throw new Error(`صيغة JSON غير صالحة: ${err?.message || 'تحقق من الأقواس والفواصل.'}`);
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('يجب أن يكون كود القالب كائن JSON منظماً يبدأ بـ { وينتهي بـ }.');
  }

  const name = String(obj.name || '').trim();
  if (!name) {
    throw new Error('كود القالب ينقصه اسم القالب في الحقل "name".');
  }

  const width = Math.max(480, Math.min(2400, Number(obj.width) || 1080));
  const height = Math.max(480, Math.min(2400, Number(obj.height) || 1080));

  const theme = obj.theme && typeof obj.theme === 'object' ? obj.theme : {};
  const photo = obj.photo && typeof obj.photo === 'object' ? obj.photo : {};
  const badge = obj.badge && typeof obj.badge === 'object' ? obj.badge : {};
  const headline = obj.headline && typeof obj.headline === 'object' ? obj.headline : {};
  const subtitle = obj.subtitle && typeof obj.subtitle === 'object' ? obj.subtitle : {};
  const brandBar = obj.brandBar && typeof obj.brandBar === 'object' ? obj.brandBar : {};

  const allowedPhotoModes = new Set(['full', 'top-card', 'circle', 'framed', 'none']);
  const allowedAlign = new Set(['right', 'center', 'left']);

  return {
    id: String(obj.id || '').trim() || `tpl-custom-${Date.now().toString(36)}`,
    schemaVersion: String(obj.schemaVersion || TEMPLATE_SCHEMA_VERSION),
    source: obj.source === 'builtin' ? 'builtin' : 'custom',
    name: name.slice(0, 60),
    category: String(obj.category || 'عام').trim().slice(0, 32),
    tags: Array.isArray(obj.tags)
      ? obj.tags.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 14)
      : [String(obj.category || 'قالب')],
    description: String(obj.description || '').trim().slice(0, 200),
    isPinned: Boolean(obj.isPinned),
    adminPinned: Boolean(obj.adminPinned || obj.isPinned),
    width,
    height,
    thumbGradient:
      Array.isArray(obj.thumbGradient) && obj.thumbGradient.length >= 2
        ? [String(obj.thumbGradient[0]), String(obj.thumbGradient[1])]
        : [String(theme.accent || '#e11d48'), String(theme.backgroundEnd || '#4c0519')],
    theme: {
      background: String(theme.background || '#190b12'),
      backgroundEnd: String(theme.backgroundEnd || theme.background || '#4c0519'),
      accent: String(theme.accent || '#e11d48'),
      accentSecondary: String(theme.accentSecondary || '#f43f5e'),
      textColor: String(theme.textColor || '#ffffff'),
      subtitleColor: String(theme.subtitleColor || '#ffe4e6'),
      badgeBg: String(theme.badgeBg || theme.accent || '#e11d48'),
      badgeText: String(theme.badgeText || '#ffffff'),
    },
    photo: {
      mode: allowedPhotoModes.has(photo.mode) ? photo.mode : 'full',
      x: Number.isFinite(Number(photo.x)) ? Number(photo.x) : 0,
      y: Number.isFinite(Number(photo.y)) ? Number(photo.y) : 0,
      w: Number.isFinite(Number(photo.w)) ? Number(photo.w) : 1,
      h: Number.isFinite(Number(photo.h)) ? Number(photo.h) : 1,
      radius: Math.max(0, Number(photo.radius) || 0),
      borderWidth: Math.max(0, Number(photo.borderWidth) || 0),
      borderColor: String(photo.borderColor || '#ffffff'),
      overlayOpacity: Number.isFinite(Number(photo.overlayOpacity))
        ? Math.max(0, Math.min(1, Number(photo.overlayOpacity)))
        : 0.72,
      overlayStyle: String(photo.overlayStyle || 'bottom-gradient'),
    },
    badge: {
      defaultText: String(badge.defaultText || obj.category || 'حجرية برس').slice(0, 42),
      x: Number.isFinite(Number(badge.x)) ? Number(badge.x) : 0.92,
      y: Number.isFinite(Number(badge.y)) ? Number(badge.y) : 0.08,
      align: allowedAlign.has(badge.align) ? badge.align : 'right',
    },
    headline: {
      x: Number.isFinite(Number(headline.x)) ? Number(headline.x) : 0.92,
      y: Number.isFinite(Number(headline.y)) ? Number(headline.y) : 0.65,
      maxWidth: Math.max(0.4, Math.min(0.94, Number(headline.maxWidth) || 0.84)),
      align: allowedAlign.has(headline.align) ? headline.align : 'right',
      fontFamily: String(headline.fontFamily || 'Alexandria'),
      fontSize: Math.max(24, Math.min(110, Number(headline.fontSize) || 56)),
      lineHeight: Math.max(1.1, Math.min(2.0, Number(headline.lineHeight) || 1.38)),
      maxLines: Math.max(1, Math.min(8, Number(headline.maxLines) || 4)),
      accentBar: headline.accentBar !== false,
    },
    subtitle: {
      defaultText: String(subtitle.defaultText || ORG_INFO.defaultAuthorName).slice(0, 90),
      yOffset: Number.isFinite(Number(subtitle.yOffset)) ? Number(subtitle.yOffset) : 28,
      fontSize: Math.max(18, Math.min(48, Number(subtitle.fontSize) || 26)),
    },
    brandBar: {
      visible: brandBar.visible !== false,
      position: brandBar.position === 'top' ? 'top' : 'bottom',
      style: String(brandBar.style || 'strip'),
    },
  };
}

/**
 * جلب كل القوالب المتاحة (المثبّتة المدمجة + القوالب السحابية المضافة من الإدارة + تثبيت المحرر).
 */
export async function listStudioTemplates() {
  const userPinnedSet = new Set(getUserPinnedTemplateIds());
  const customList = [];

  try {
    const colRef = collection(db, TEMPLATES_COLLECTION);
    let snap;
    try {
      snap = await getDocs(query(colRef, orderBy('updatedAt', 'desc'), limit(60)));
    } catch {
      snap = await getDocs(query(colRef, limit(60)));
    }

    for (const d of snap.docs) {
      try {
        const raw = { id: d.id, ...(d.data() || {}), source: 'custom' };
        const normalized = validateAndNormalizeTemplateJson(raw);
        normalized.id = d.id;
        customList.push(normalized);
      } catch {
        // تجاهل أي سجل تالف دون تعطيل بقية القوالب
      }
    }
  } catch {
    // في حال عدم توفر الشبكة أو عدم إنشاء المجموعة بعد، نعرض القوالب المدمجة بسلاسة
  }

  const combined = [...customList, ...BUILTIN_TEMPLATES.map((t) => ({ ...t }))].map((tpl) => {
    const userPinned = userPinnedSet.has(tpl.id);
    return {
      ...tpl,
      userPinned,
      isPinned: Boolean(tpl.adminPinned || tpl.isPinned || userPinned),
    };
  });

  // ترتيب ذكي: المثبّت من الإدارة أولاً، ثم المثبّت من المحرر، ثم البقية
  combined.sort((a, b) => {
    const scoreA = (a.adminPinned ? 2 : 0) + (a.userPinned ? 1 : 0);
    const scoreB = (b.adminPinned ? 2 : 0) + (b.userPinned ? 1 : 0);
    return scoreB - scoreA;
  });

  return combined;
}

/**
 * حفظ قالب مخصّص (مثل قالب JSON مستورد من Gemini) في Firestore ليظهر لكل المحررين.
 */
export async function saveCustomTemplate(templateInput, { templateId = '' } = {}) {
  const normalized = validateAndNormalizeTemplateJson(templateInput);
  const state = getState();
  const uid = state.auth?.user?.uid || '';

  const payload = {
    ...normalized,
    source: 'custom',
    updatedByUid: uid,
    updatedAt: serverTimestamp(),
  };
  delete payload.id;

  if (templateId) {
    await updateDoc(doc(db, TEMPLATES_COLLECTION, templateId), payload);
    return { ...normalized, id: templateId };
  }

  payload.createdByUid = uid;
  payload.createdAt = serverTimestamp();
  const ref = await addDoc(collection(db, TEMPLATES_COLLECTION), payload);
  return { ...normalized, id: ref.id };
}

/**
 * حذف قالب مخصّص من Firestore.
 */
export async function deleteCustomTemplate(templateId) {
  const id = String(templateId || '').trim();
  if (!id) throw new Error('معرّف القالب غير محدد.');
  await deleteDoc(doc(db, TEMPLATES_COLLECTION, id));
  return { ok: true, id };
}

// =============================================================================
// 5. محرك الرسم الحي عالي الدقة على HTML5 Canvas (أدوات المونتاج الكاملة)
// =============================================================================

function loadImageCached(src) {
  if (!src) return Promise.resolve(null);
  if (decodedImageCache.has(src)) {
    return Promise.resolve(decodedImageCache.get(src));
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      if (decodedImageCache.size >= MAX_IMAGE_CACHE_SIZE) {
        const oldestKey = decodedImageCache.keys().next().value;
        if (oldestKey) decodedImageCache.delete(oldestKey);
      }
      decodedImageCache.set(src, img);
      resolve(img);
    };

    img.onerror = () => {
      resolve(null);
    };

    img.src = src;
  });
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * رسم الصورة داخل إطار مع دعم التكبير والتحريك (cover + scale + offset).
 */
function drawPhotoCover(ctx, img, boxX, boxY, boxW, boxH, scale = 1, offsetX = 0, offsetY = 0) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const baseRatio = Math.max(boxW / iw, boxH / ih);
  const drawW = iw * baseRatio * Math.max(0.5, scale);
  const drawH = ih * baseRatio * Math.max(0.5, scale);

  const cx = boxX + (boxW - drawW) / 2 + (offsetX / 100) * boxW * 0.5;
  const cy = boxY + (boxH - drawH) / 2 + (offsetY / 100) * boxH * 0.5;
  ctx.drawImage(img, cx, cy, drawW, drawH);
}

/**
 * تقسيم النص العربي إلى أسطر متوازنة داخل عرض محدد مع احترام فواصل الأسطر اليدوية.
 */
function wrapArabicLines(ctx, text, maxWidth, maxLines = 4) {
  const clean = String(text || '').trim();
  if (!clean) return [];

  const paragraphs = clean.split(/\r?\n/);
  const lines = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
        if (lines.length >= maxLines) break;
      }
    }

    if (lines.length < maxLines && current) {
      lines.push(current);
    }
    if (lines.length >= maxLines) break;
  }

  return lines.slice(0, maxLines);
}

/**
 * استخراج الإعدادات الافتراضية القابلة للتعديل لقالب معيّن (لربط أزرار وشرائط المونتاج).
 */
export function buildDefaultEditorStateForTemplate(template, { title = '', source = '' } = {}) {
  const tpl = template || BUILTIN_TEMPLATES[0];
  return {
    headlineText: String(title || '').trim(),
    badgeText: tpl.badge?.defaultText || tpl.category || 'حجرية برس',
    subtitleText: String(source || tpl.subtitle?.defaultText || ORG_INFO.defaultAuthorName).trim(),
    fontFamily: tpl.headline?.fontFamily || 'Alexandria',
    fontSize: Number(tpl.headline?.fontSize) || 56,
    textYPercent: Math.round((Number(tpl.headline?.y) || 0.65) * 100),
    textAlign: tpl.headline?.align || 'right',
    textColor: tpl.theme?.textColor || '#ffffff',
    accentColor: tpl.theme?.accent || '#e11d48',
    photoFrame: tpl.photo?.mode || 'full',
    photoScale: 100,
    photoOffsetX: 0,
    photoOffsetY: 0,
    overlayOpacity: Math.round((Number(tpl.photo?.overlayOpacity) || 0.72) * 100),
    showBadge: true,
    showBrandBar: tpl.brandBar?.visible !== false,
  };
}

/**
 * رسم القالب الكامل بدقة عالية على عنصر Canvas مع تطبيق جميع تعديلات الصحفي لحظياً.
 */
export async function renderTemplateToCanvas(canvas, template, editorState = {}, photoSrc = '') {
  if (!(canvas instanceof HTMLCanvasElement)) return;

  const tpl = template || BUILTIN_TEMPLATES[0];
  const W = Number(tpl.width) || 1080;
  const H = Number(tpl.height) || 1080;

  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const theme = tpl.theme || {};
  const accent = editorState.accentColor || theme.accent || '#e11d48';
  const textColor = editorState.textColor || theme.textColor || '#ffffff';
  const subtitleColor = theme.subtitleColor || textColor;
  const frameMode = editorState.photoFrame || tpl.photo?.mode || 'full';
  const overlayAlpha = Math.max(
    0,
    Math.min(1, (Number(editorState.overlayOpacity ?? (tpl.photo?.overlayOpacity ?? 0.72) * 100)) / 100)
  );

  // 1) الخلفية المتدرجة الأساسية
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, theme.background || '#190b12');
  bgGrad.addColorStop(1, theme.backgroundEnd || theme.background || '#4c0519');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // هالة ضوئية زخرفية خفيفة عند غياب الصورة أو في القوالب النهارية
  ctx.save();
  const orbGrad = ctx.createRadialGradient(W * 0.16, H * 0.14, 10, W * 0.16, H * 0.14, W * 0.52);
  orbGrad.addColorStop(0, `${accent}2b`);
  orbGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = orbGrad;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // 2) رسم الصورة داخل الإطار المختار (كامل / بطاقة علوية / دائري / بإطار منحني)
  const photoImg = photoSrc && frameMode !== 'none' ? await loadImageCached(photoSrc) : null;
  const scale = (Number(editorState.photoScale) || 100) / 100;
  const offX = Number(editorState.photoOffsetX) || 0;
  const offY = Number(editorState.photoOffsetY) || 0;

  let photoBox = { x: 0, y: 0, w: W, h: H, radius: 0, isCircle: false, borderWidth: 0 };

  if (frameMode === 'circle') {
    const size = Math.round(W * (tpl.photo?.mode === 'circle' ? tpl.photo.w || 0.34 : 0.34));
    const cx = Math.round(W * (tpl.photo?.mode === 'circle' ? tpl.photo.x || 0.5 : 0.5));
    const cy = Math.round(H * (tpl.photo?.mode === 'circle' ? tpl.photo.y || 0.25 : 0.25));
    photoBox = {
      x: cx - size / 2,
      y: cy - size / 2,
      w: size,
      h: size,
      radius: size / 2,
      isCircle: true,
      borderWidth: Math.max(8, Number(tpl.photo?.borderWidth) || 10),
    };
  } else if (frameMode === 'top-card') {
    photoBox = {
      x: Math.round(W * 0.05),
      y: Math.round(H * 0.05),
      w: Math.round(W * 0.9),
      h: Math.round(H * 0.49),
      radius: 36,
      isCircle: false,
      borderWidth: 2,
    };
  } else if (frameMode === 'framed') {
    photoBox = {
      x: Math.round(W * 0.05),
      y: Math.round(H * 0.05),
      w: Math.round(W * 0.9),
      h: Math.round(H * 0.9),
      radius: 40,
      isCircle: false,
      borderWidth: 4,
    };
  }

  if (frameMode !== 'none') {
    ctx.save();
    if (photoBox.isCircle) {
      ctx.beginPath();
      ctx.arc(
        photoBox.x + photoBox.w / 2,
        photoBox.y + photoBox.h / 2,
        photoBox.w / 2,
        0,
        Math.PI * 2
      );
      ctx.closePath();
    } else if (photoBox.radius > 0) {
      drawRoundedRectPath(ctx, photoBox.x, photoBox.y, photoBox.w, photoBox.h, photoBox.radius);
    } else {
      ctx.beginPath();
      ctx.rect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
    }
    ctx.clip();

    if (photoImg) {
      drawPhotoCover(ctx, photoImg, photoBox.x, photoBox.y, photoBox.w, photoBox.h, scale, offX, offY);
    } else if (frameMode === 'circle' || frameMode === 'top-card') {
      // خلفية بديلة أنيقة داخل الإطار قبل اختيار الصورة
      const phGrad = ctx.createLinearGradient(
        photoBox.x,
        photoBox.y,
        photoBox.x + photoBox.w,
        photoBox.y + photoBox.h
      );
      phGrad.addColorStop(0, `${accent}33`);
      phGrad.addColorStop(1, `${accent}14`);
      ctx.fillStyle = phGrad;
      ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
    }

    // طبقة التدرج/التعتيم لحماية وضوح النص فوق الصورة
    const overlayStyle = tpl.photo?.overlayStyle || 'bottom-gradient';
    if (overlayAlpha > 0 && frameMode !== 'circle') {
      if (overlayStyle === 'full-tint') {
        ctx.fillStyle = `rgba(18, 10, 16, ${overlayAlpha.toFixed(2)})`;
        ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
      } else if (overlayStyle !== 'none') {
        const ovGrad = ctx.createLinearGradient(0, photoBox.y + photoBox.h * 0.22, 0, photoBox.y + photoBox.h);
        ovGrad.addColorStop(0, 'rgba(15, 8, 14, 0.04)');
        ovGrad.addColorStop(0.55, `rgba(15, 8, 14, ${(overlayAlpha * 0.58).toFixed(2)})`);
        ovGrad.addColorStop(1, `rgba(15, 8, 14, ${Math.min(0.95, overlayAlpha + 0.14).toFixed(2)})`);
        ctx.fillStyle = ovGrad;
        ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
      }
    }
    ctx.restore();

    // رسم الإطار الخارجي للصورة (الدائري أو المنحني)
    if (photoBox.borderWidth > 0) {
      ctx.save();
      ctx.lineWidth = photoBox.borderWidth;
      ctx.strokeStyle = tpl.photo?.borderColor || '#ffffff';
      if (photoBox.isCircle) {
        ctx.beginPath();
        ctx.arc(
          photoBox.x + photoBox.w / 2,
          photoBox.y + photoBox.h / 2,
          photoBox.w / 2,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      } else if (photoBox.radius > 0) {
        drawRoundedRectPath(ctx, photoBox.x, photoBox.y, photoBox.w, photoBox.h, photoBox.radius);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 3) رسم الشارة (مثل: عاجل / تصريح خاص / تقرير خاص)
  const fontsList = getAvailableTemplateFonts();
  const selectedFontObj =
    fontsList.find((f) => f.id === editorState.fontFamily) || fontsList[0];
  const fontFamilyStack = selectedFontObj.family;

  const showBadge = editorState.showBadge !== false;
  const badgeText = String(editorState.badgeText || '').trim();

  if (showBadge && badgeText) {
    ctx.save();
    ctx.direction = 'rtl';
    const badgeFontSize = 28;
    ctx.font = `800 ${badgeFontSize}px ${fontFamilyStack}`;
    const textMetrics = ctx.measureText(badgeText);
    const padX = 28;
    const pillW = Math.min(W * 0.72, Math.max(120, textMetrics.width + padX * 2));
    const pillH = 54;

    const badgeAlign = editorState.textAlign || tpl.badge?.align || 'right';
    const badgeY = Math.round(H * (Number(tpl.badge?.y) || 0.08));
    let pillX;
    if (badgeAlign === 'center') {
      pillX = Math.round((W - pillW) / 2);
    } else if (badgeAlign === 'left') {
      pillX = Math.round(W * 0.08);
    } else {
      pillX = Math.round(W * (Number(tpl.badge?.x) || 0.92) - pillW);
    }

    drawRoundedRectPath(ctx, pillX, badgeY, pillW, pillH, 16);
    ctx.fillStyle = accent;
    ctx.shadowColor = 'rgba(0,0,0,0.22)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.fillStyle = theme.badgeText || '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, pillX + pillW / 2, badgeY + pillH / 2 + 1);
    ctx.restore();
  }

  // 4) رسم العنوان الرئيسي بتحكم كامل (الموضع، الحجم، المحاذاة، الخط، واللون)
  const headlineText =
    String(editorState.headlineText || '').trim() || 'اكتب عنوان الخبر ليظهر هنا مباشرة';
  const fontSize = Math.max(26, Math.min(96, Number(editorState.fontSize) || 56));
  const lineHeightPx = Math.round(fontSize * (Number(tpl.headline?.lineHeight) || 1.38));
  const textAlign = editorState.textAlign || tpl.headline?.align || 'right';
  const maxTextW = Math.round(W * (Number(tpl.headline?.maxWidth) || 0.84));
  const startY = Math.round((Math.max(12, Math.min(84, Number(editorState.textYPercent) || 65)) / 100) * H);

  ctx.save();
  ctx.direction = 'rtl';
  ctx.font = `800 ${fontSize}px ${fontFamilyStack}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = textAlign;

  const lines = wrapArabicLines(ctx, headlineText, maxTextW, tpl.headline?.maxLines || 4);

  let anchorX;
  if (textAlign === 'center') anchorX = W / 2;
  else if (textAlign === 'left') anchorX = W * 0.08;
  else anchorX = W * 0.92;

  // شريط قرمزي جانبي أنيق بجانب العنوان في القوالب ذات المحاذاة اليمنى
  if (tpl.headline?.accentBar && textAlign === 'right' && lines.length > 0) {
    const barH = Math.max(lineHeightPx, lines.length * lineHeightPx - 8);
    drawRoundedRectPath(ctx, anchorX + 18, startY + 6, 9, barH, 5);
    ctx.fillStyle = accent;
    ctx.fill();
  }

  // ظل لطيف يحمي وضوح النص الأبيض فوق الصور دون تشويه القوالب البيضاء
  const isLightText = textColor.toLowerCase() === '#ffffff' || textColor.toLowerCase() === '#fff';
  if (isLightText) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
  }

  ctx.fillStyle = textColor;
  for (let i = 0; i < lines.length; i += 1) {
    ctx.fillText(lines[i], anchorX, startY + i * lineHeightPx);
  }
  ctx.restore();

  // 5) السطر الثانوي (المصدر أو اسم المتحدث)
  const subtitleText = String(editorState.subtitleText || '').trim();
  if (subtitleText) {
    const subY = startY + Math.max(1, lines.length) * lineHeightPx + (Number(tpl.subtitle?.yOffset) || 24);
    if (subY < H - 76) {
      ctx.save();
      ctx.direction = 'rtl';
      const subSize = Number(tpl.subtitle?.fontSize) || 26;
      ctx.font = `700 ${subSize}px ${fontFamilyStack}`;
      ctx.textAlign = textAlign;
      ctx.textBaseline = 'top';
      ctx.fillStyle = subtitleColor;
      ctx.fillText(subtitleText, anchorX, subY, maxTextW);
      ctx.restore();
    }
  }

  // 6) شريط الهوية الرسمي في الأسفل (حجرية برس — RAWI-YE.COM)
  if (editorState.showBrandBar !== false) {
    const brandName = getState().settings?.branding?.studioName
      ? ORG_INFO.defaultAuthorName
      : ORG_INFO.defaultAuthorName;
    const brandStyle = tpl.brandBar?.style || 'strip';

    ctx.save();
    ctx.direction = 'rtl';

    if (brandStyle === 'strip') {
      ctx.fillStyle = accent;
      ctx.fillRect(0, H - 64, W, 64);

      ctx.fillStyle = '#ffffff';
      ctx.font = `800 24px ${fontFamilyStack}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillText(brandName, W - 44, H - 32);

      ctx.font = `700 21px ${fontFamilyStack}`;
      ctx.textAlign = 'left';
      ctx.globalAlpha = 0.92;
      ctx.fillText('hujariyapress.rawi-ye.com', 44, H - 32);
    } else if (brandStyle === 'pill') {
      const pillW = 330;
      const pillH = 48;
      const pillX = (W - pillW) / 2;
      const pillY = H - 76;
      drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 24);
      ctx.fillStyle = accent;
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = `800 22px ${fontFamilyStack}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${brandName}  •  RAWI-YE`, W / 2, pillY + pillH / 2 + 1);
    } else {
      ctx.fillStyle = textColor;
      ctx.globalAlpha = 0.72;
      ctx.font = `800 22px ${fontFamilyStack}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillText(brandName, W - 52, H - 36);
      ctx.textAlign = 'left';
      ctx.fillText('RAWI-YE.COM', 52, H - 36);
    }
    ctx.restore();
  }
}

// =============================================================================
// 6. أدوات التصدير: تحميل الصورة إلى الهاتف + مشاركتها عبر تطبيقات الجهاز
// =============================================================================

export function canvasToExportBlob(canvas, { mimeType = 'image/png', quality = 0.94 } = {}) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('تعذّر تصدير الصورة من القالب الحالي.'));
        },
        mimeType,
        quality
      );
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * تحميل الصورة المصممة مباشرة إلى ذاكرة الهاتف أو الجهاز بجودة عالية.
 */
export async function downloadCanvasImage(canvas, baseName = 'hujariyapress-design') {
  const blob = await canvasToExportBlob(canvas, { mimeType: 'image/png', quality: 0.95 });
  const safeName = String(baseName || 'hujariyapress-design')
    .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 48);

  const fileName = `${safeName || 'hujariyapress'}-${Date.now().toString(36)}.png`;
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { ok: true, fileName, size: blob.size };
}

/**
 * مشاركة الصورة المصممة فوراً عبر تطبيقات الهاتف (واتساب، فيسبوك، تليجرام، إلخ)
 * مع التحوّل التلقائي إلى التحميل إذا كان المتصفح لا يدعم مشاركة الملفات.
 */
export async function shareCanvasImage(
  canvas,
  { title = 'حجرية برس', text = '', baseName = 'hujariyapress-card' } = {}
) {
  const blob = await canvasToExportBlob(canvas, { mimeType: 'image/png', quality: 0.95 });
  const fileName = `${String(baseName || 'hujariyapress').slice(0, 36)}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    await navigator.share({
      title: String(title || ORG_INFO.defaultAuthorName),
      text: String(text || ''),
      files: [file],
    });
    return { shared: true, downloaded: false };
  }

  // بديل نظيف عند غياب دعم مشاركة الملفات
  await downloadCanvasImage(canvas, baseName);
  return { shared: false, downloaded: true };
}

// === END OF js/services/templates-service.js ===
