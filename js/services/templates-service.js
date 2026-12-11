// =============================================================================
// خدمة محرك القوالب ومونتاج الصور عالي الدقة — استوديو حجرية برس
// حزمة القوالب المثبّتة + دمج قوالب Firestore + عقد JSON لاستيراد أكواد Gemini
// يدعم: طبقة شعار الموقع المستقل + عناوين متعددة بمواضع حرة X/Y + مقاسات متعددة
// شارة عاجل فخمة وبارزة + هوية «حجرية برس» النقية — رسم حي على Canvas وتحميل ومشاركة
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

// ذاكرة مؤقتة خفيفة للصور والشعارات المفكوكة لتسريع السحب المباشر على شاشة الهاتف
const decodedImageCache = new Map();
const MAX_IMAGE_CACHE_SIZE = 20;

// =============================================================================
// 1. مقاسات التصميم القياسية ومواصفة الكود الخارجي (عقد JSON لقوالب Gemini)
// =============================================================================

export const TEMPLATE_SCHEMA_VERSION = '1.2';

export const CANVAS_SIZE_PRESETS = Object.freeze([
  { id: 'square', label: 'مربع 1:1', width: 1080, height: 1080 },
  { id: 'portrait', label: 'بورتريه 4:5', width: 1080, height: 1350 },
  { id: 'story', label: 'ستوري 9:16', width: 1080, height: 1920 },
  { id: 'wide', label: 'عريض 16:9', width: 1600, height: 900 },
]);

/**
 * نص الأمر الجاهز للنسخ وإرساله إلى Gemini عند الرغبة في توليد كود قالب جديد للاستوديو.
 */
export const GEMINI_TEMPLATE_SPEC_PROMPT = `أريد منك تصميم قالب إخباري لاستوديو «حجرية برس» بصيغة JSON صالحة فقط (بدون أي شرح خارج كود JSON) وفق هذا العقد القياسي تماماً:
{
  "schemaVersion": "1.2",
  "name": "اسم القالب المختصر بالعربية",
  "category": "عاجل | بطاقة | تقرير | ميداني | بيان | إنفوجرافيك",
  "tags": ["عاجل", "الحجرية", "تصميم"],
  "description": "وصف موجز لاستخدام القالب",
  "isPinned": false,
  "width": 1080,
  "height": 1080,
  "thumbGradient": ["#d91b3e", "#7a0920"],
  "theme": {
    "background": "#140910",
    "backgroundEnd": "#3b0718",
    "accent": "#d91b3e",
    "accentSecondary": "#f43f5e",
    "textColor": "#ffffff",
    "subtitleColor": "#ffe4e6",
    "badgeBg": "#d91b3e",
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
    "overlayOpacity": 0.74,
    "overlayStyle": "bottom-gradient | full-tint | top-bottom | none"
  },
  "badge": {
    "defaultText": "عاجل",
    "style": "breaking | editorial",
    "x": 0.92,
    "y": 0.065,
    "align": "right | center | left"
  },
  "headline": {
    "x": 0.92,
    "y": 0.62,
    "maxWidth": 0.84,
    "align": "right | center | left",
    "fontFamily": "Alexandria",
    "fontSize": 60,
    "lineHeight": 1.38,
    "maxLines": 4,
    "accentBar": true
  },
  "subtitle": {
    "defaultText": "حجرية برس — متابعة خاصة",
    "yOffset": 30,
    "fontSize": 28
  },
  "logo": {
    "visible": false,
    "x": 0.12,
    "y": 0.1,
    "size": 112,
    "opacity": 100,
    "shape": "rounded | circle | none"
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
// 3. حزمة القوالب الأساسية المثبّتة من الإدارة (تعمل فوراً حتى بدون إنترنت)
// =============================================================================

export const BUILTIN_TEMPLATES = Object.freeze([
  {
    id: 'tpl-breaking-crimson',
    schemaVersion: '1.2',
    source: 'builtin',
    name: 'عاجل — قرمزي',
    category: 'عاجل',
    tags: ['عاجل', 'خبر سريع', 'طارئ', 'هام', 'قرمزي', 'حجرية برس'],
    description: 'قالب الأخبار العاجلة الرسمي بشارة عاجل فخمة وبارزة وتدرّج سفلي لقراءة فورية.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#d91b3e', '#7a0920'],
    theme: {
      background: '#16080f',
      backgroundEnd: '#470618',
      accent: '#d91b3e',
      accentSecondary: '#f43f5e',
      textColor: '#ffffff',
      subtitleColor: '#ffe4e6',
      badgeBg: '#d91b3e',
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
      style: 'breaking',
      x: 0.92,
      y: 0.065,
      align: 'right',
    },
    headline: {
      x: 0.92,
      y: 0.62,
      maxWidth: 0.84,
      align: 'right',
      fontFamily: 'Alexandria',
      fontSize: 60,
      lineHeight: 1.38,
      maxLines: 4,
      accentBar: true,
    },
    subtitle: {
      defaultText: 'متابعة عاجلة',
      yOffset: 28,
      fontSize: 28,
    },
    logo: {
      visible: false,
      x: 0.11,
      y: 0.1,
      size: 108,
      opacity: 100,
      shape: 'rounded',
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'strip',
    },
  },
  {
    id: 'tpl-quote-portrait',
    schemaVersion: '1.2',
    source: 'builtin',
    name: 'بطاقة تصريح',
    category: 'بطاقة',
    tags: ['بطاقة', 'تصريح', 'اقتباس', 'شخصية', 'كارت', 'مقولة', 'بورتريه'],
    description: 'بطاقة شخصية نهارية قرمزية فاتحة بإطار صورة دائري أنيق لإبراز التصريحات والمقولات.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#e11d48', '#9f1239'],
    theme: {
      background: '#fff1f2',
      backgroundEnd: '#ffe4e6',
      accent: '#d91b3e',
      accentSecondary: '#f43f5e',
      textColor: '#1e161d',
      subtitleColor: '#9f1239',
      badgeBg: '#d91b3e',
      badgeText: '#ffffff',
    },
    photo: {
      mode: 'circle',
      x: 0.5,
      y: 0.22,
      w: 0.32,
      h: 0.32,
      radius: 999,
      borderWidth: 10,
      borderColor: '#ffffff',
      overlayOpacity: 0,
      overlayStyle: 'none',
    },
    badge: {
      defaultText: 'تصريح خاص',
      style: 'editorial',
      x: 0.5,
      y: 0.42,
      align: 'center',
    },
    headline: {
      x: 0.5,
      y: 0.53,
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
      yOffset: 28,
      fontSize: 28,
    },
    logo: {
      visible: false,
      x: 0.11,
      y: 0.09,
      size: 98,
      opacity: 100,
      shape: 'circle',
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'pill',
    },
  },
  {
    id: 'tpl-report-feature',
    schemaVersion: '1.2',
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
      accent: '#d91b3e',
      accentSecondary: '#1e293b',
      textColor: '#1e161d',
      subtitleColor: '#64748b',
      badgeBg: '#1e161d',
      badgeText: '#ffffff',
    },
    photo: {
      mode: 'top-card',
      x: 0.05,
      y: 0.045,
      w: 0.9,
      h: 0.46,
      radius: 34,
      borderWidth: 0,
      borderColor: '#ffffff',
      overlayOpacity: 0.14,
      overlayStyle: 'bottom-gradient',
    },
    badge: {
      defaultText: 'تقرير خاص',
      style: 'editorial',
      x: 0.92,
      y: 0.535,
      align: 'right',
    },
    headline: {
      x: 0.92,
      y: 0.63,
      maxWidth: 0.84,
      align: 'right',
      fontFamily: 'Alexandria',
      fontSize: 50,
      lineHeight: 1.38,
      maxLines: 3,
      accentBar: true,
    },
    subtitle: {
      defaultText: 'وحدة التقارير والتحقيقات',
      yOffset: 24,
      fontSize: 26,
    },
    logo: {
      visible: false,
      x: 0.12,
      y: 0.11,
      size: 100,
      opacity: 100,
      shape: 'rounded',
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'minimal',
    },
  },
  {
    id: 'tpl-field-pulse',
    schemaVersion: '1.2',
    source: 'builtin',
    name: 'نبض الميدان',
    category: 'ميداني',
    tags: ['ميداني', 'تغطية', 'الحجرية', 'تعز', 'التربة', 'صورة', 'خبر'],
    description: 'إطار ميداني بحدود ناعمة يبرز الصورة الميدانية مع عنوان سفلي محكم.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#0f766e', '#115e59'],
    theme: {
      background: '#0f172a',
      backgroundEnd: '#1e293b',
      accent: '#d91b3e',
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
      style: 'editorial',
      x: 0.88,
      y: 0.095,
      align: 'right',
    },
    headline: {
      x: 0.88,
      y: 0.62,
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
    logo: {
      visible: false,
      x: 0.14,
      y: 0.13,
      size: 102,
      opacity: 100,
      shape: 'rounded',
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'minimal',
    },
  },
  {
    id: 'tpl-official-statement',
    schemaVersion: '1.2',
    source: 'builtin',
    name: 'بيان وتنويه',
    category: 'بيان',
    tags: ['بيان', 'تنويه', 'تعميم', 'إعلان', 'بلاغ', 'رسمي', 'نعي', 'تهنئة'],
    description: 'قالب نصي فائق النظافة للبيانات والتنويهات العاجلة يعمل ببراعة حتى بدون صورة.',
    isPinned: false,
    adminPinned: false,
    width: 1080,
    height: 1080,
    thumbGradient: ['#e11d48', '#881337'],
    theme: {
      background: '#ffffff',
      backgroundEnd: '#ffe4e6',
      accent: '#d91b3e',
      accentSecondary: '#f43f5e',
      textColor: '#1e161d',
      subtitleColor: '#6d5866',
      badgeBg: '#d91b3e',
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
      style: 'breaking',
      x: 0.5,
      y: 0.14,
      align: 'center',
    },
    headline: {
      x: 0.5,
      y: 0.31,
      maxWidth: 0.8,
      align: 'center',
      fontFamily: 'Alexandria',
      fontSize: 58,
      lineHeight: 1.48,
      maxLines: 5,
      accentBar: false,
    },
    subtitle: {
      defaultText: 'بيان إعلامي',
      yOffset: 36,
      fontSize: 28,
    },
    logo: {
      visible: false,
      x: 0.11,
      y: 0.09,
      size: 104,
      opacity: 100,
      shape: 'none',
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'strip',
    },
  },
  {
    id: 'tpl-stat-highlight',
    schemaVersion: '1.2',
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
      accent: '#d91b3e',
      accentSecondary: '#fbbf24',
      textColor: '#ffffff',
      subtitleColor: '#fecdd3',
      badgeBg: '#d91b3e',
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
      style: 'editorial',
      x: 0.5,
      y: 0.17,
      align: 'center',
    },
    headline: {
      x: 0.5,
      y: 0.35,
      maxWidth: 0.82,
      align: 'center',
      fontFamily: 'Alexandria',
      fontSize: 60,
      lineHeight: 1.42,
      maxLines: 4,
      accentBar: false,
    },
    subtitle: {
      defaultText: 'رصد اقتصادي وميداني',
      yOffset: 34,
      fontSize: 28,
    },
    logo: {
      visible: false,
      x: 0.11,
      y: 0.09,
      size: 104,
      opacity: 100,
      shape: 'rounded',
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
  const logo = obj.logo && typeof obj.logo === 'object' ? obj.logo : {};
  const brandBar = obj.brandBar && typeof obj.brandBar === 'object' ? obj.brandBar : {};

  const allowedPhotoModes = new Set(['full', 'top-card', 'circle', 'framed', 'none']);
  const allowedAlign = new Set(['right', 'center', 'left']);
  const allowedLogoShapes = new Set(['none', 'rounded', 'circle']);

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
        : [String(theme.accent || '#d91b3e'), String(theme.backgroundEnd || '#4c0519')],
    theme: {
      background: String(theme.background || '#16080f'),
      backgroundEnd: String(theme.backgroundEnd || theme.background || '#470618'),
      accent: String(theme.accent || '#d91b3e'),
      accentSecondary: String(theme.accentSecondary || '#f43f5e'),
      textColor: String(theme.textColor || '#ffffff'),
      subtitleColor: String(theme.subtitleColor || '#ffe4e6'),
      badgeBg: String(theme.badgeBg || theme.accent || '#d91b3e'),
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
      style: badge.style === 'breaking' ? 'breaking' : 'editorial',
      x: Number.isFinite(Number(badge.x)) ? Number(badge.x) : 0.92,
      y: Number.isFinite(Number(badge.y)) ? Number(badge.y) : 0.065,
      align: allowedAlign.has(badge.align) ? badge.align : 'right',
    },
    headline: {
      x: Number.isFinite(Number(headline.x)) ? Number(headline.x) : 0.92,
      y: Number.isFinite(Number(headline.y)) ? Number(headline.y) : 0.62,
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
    logo: {
      visible: Boolean(logo.visible),
      x: Number.isFinite(Number(logo.x)) ? Number(logo.x) : 0.11,
      y: Number.isFinite(Number(logo.y)) ? Number(logo.y) : 0.1,
      size: Math.max(48, Math.min(260, Number(logo.size) || 108)),
      opacity: Math.max(15, Math.min(100, Number(logo.opacity) || 100)),
      shape: allowedLogoShapes.has(logo.shape) ? logo.shape : 'rounded',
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
    // عند عدم توفر الشبكة أو قبل إضافة قوالب سحابية تُعرض القوالب المدمجة بسلاسة
  }

  const combined = [...customList, ...BUILTIN_TEMPLATES.map((t) => ({ ...t }))].map((tpl) => {
    const userPinned = userPinnedSet.has(tpl.id);
    return {
      ...tpl,
      userPinned,
      isPinned: Boolean(tpl.adminPinned || tpl.isPinned || userPinned),
    };
  });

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
// 5. إنشاء طبقة عنوان إضافي وحالة المحرر الافتراضية (متوافق مع الدفتر والمونتاج)
// =============================================================================

export function createExtraTitleLayer(overrides = {}) {
  return {
    id: String(overrides.id || `ttl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    text: String(overrides.text || 'عنوان إضافي جديد'),
    xPercent: Number.isFinite(Number(overrides.xPercent)) ? Number(overrides.xPercent) : 50,
    yPercent: Number.isFinite(Number(overrides.yPercent)) ? Number(overrides.yPercent) : 44,
    fontSize: Math.max(20, Math.min(92, Number(overrides.fontSize) || 38)),
    fontFamily: String(overrides.fontFamily || 'Alexandria'),
    color: String(overrides.color || '#ffffff'),
    align: ['right', 'center', 'left'].includes(overrides.align) ? overrides.align : 'center',
    bgColor: String(overrides.bgColor || 'rgba(20,12,18,0.68)'),
    maxWidthPercent: Math.max(30, Math.min(92, Number(overrides.maxWidthPercent) || 80)),
  };
}

function resolveDefaultPublicLogoUrl() {
  const branding = getState().settings?.branding || {};
  return String(
    branding.publicLogoUrl ||
      branding.siteLogoUrl ||
      branding.squareLogoUrl ||
      './assets/icons/studio-icon.svg'
  ).trim();
}

/**
 * استخراج الإعدادات الافتراضية القابلة للتعديل لقالب معيّن (تشمل الشعار والعناوين المتعددة).
 */
export function buildDefaultEditorStateForTemplate(template, { title = '', source = '' } = {}) {
  const tpl = template || BUILTIN_TEMPLATES[0];
  const branding = getState().settings?.branding || {};
  const hasExplicitPublicLogo = Boolean(branding.publicLogoUrl || branding.siteLogoUrl);
  const headlineAlign = tpl.headline?.align || 'right';
  const defaultTextX =
    Number.isFinite(Number(tpl.headline?.x))
      ? Math.round(Number(tpl.headline.x) * 100)
      : headlineAlign === 'center'
      ? 50
      : headlineAlign === 'left'
      ? 8
      : 92;

  return {
    canvasWidth: Number(tpl.width) || 1080,
    canvasHeight: Number(tpl.height) || 1080,
    headlineText: String(title || '').trim(),
    badgeText: tpl.badge?.defaultText || tpl.category || 'عاجل',
    badgeXPercent: Math.round((Number(tpl.badge?.x) || 0.92) * 100),
    badgeYPercent: Math.round((Number(tpl.badge?.y) || 0.065) * 100),
    subtitleText: String(source || tpl.subtitle?.defaultText || ORG_INFO.defaultAuthorName).trim(),
    fontFamily: tpl.headline?.fontFamily || 'Alexandria',
    fontSize: Number(tpl.headline?.fontSize) || 56,
    textXPercent: defaultTextX,
    textYPercent: Math.round((Number(tpl.headline?.y) || 0.62) * 100),
    textAlign: headlineAlign,
    textColor: tpl.theme?.textColor || '#ffffff',
    accentColor: tpl.theme?.accent || '#d91b3e',
    photoFrame: tpl.photo?.mode || 'full',
    photoScale: 100,
    photoOffsetX: 0,
    photoOffsetY: 0,
    overlayOpacity: Math.round((Number(tpl.photo?.overlayOpacity) || 0.72) * 100),
    showBadge: true,
    showBrandBar: tpl.brandBar?.visible !== false,
    // طبقة شعار الموقع المستقل
    showLogo: Boolean(tpl.logo?.visible || hasExplicitPublicLogo),
    logoSrc: resolveDefaultPublicLogoUrl(),
    logoXPercent: Math.round((Number(tpl.logo?.x) || 0.11) * 100),
    logoYPercent: Math.round((Number(tpl.logo?.y) || 0.1) * 100),
    logoSize: Number(tpl.logo?.size) || 108,
    logoOpacity: Number(tpl.logo?.opacity) || 100,
    logoShape: tpl.logo?.shape || 'rounded',
    // طبقة العناوين الإضافية الحرة
    extraTitles: [],
  };
}

// =============================================================================
// 6. محرك الرسم الحي عالي الدقة على HTML5 Canvas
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

function shiftHexColor(hex, factor = 0.72) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#880d25';
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `rgb(${r}, ${g}, ${b})`;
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

function drawPhotoContain(ctx, img, boxX, boxY, boxW, boxH) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const ratio = Math.min(boxW / iw, boxH / ih);
  const drawW = iw * ratio;
  const drawH = ih * ratio;
  const dx = boxX + (boxW - drawW) / 2;
  const dy = boxY + (boxH - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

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

function resolveFontStack(fontId) {
  const fontsList = getAvailableTemplateFonts();
  const found = fontsList.find((f) => f.id === fontId) || fontsList[0];
  return found.family;
}

function resolveCleanPublicBrandName() {
  const branding = getState().settings?.branding || {};
  const customPublic = String(branding.publicBrandName || branding.templateBrandName || '').trim();
  return customPublic || ORG_INFO.defaultAuthorName;
}

function resolveOptionalBrandTagline() {
  const branding = getState().settings?.branding || {};
  return String(branding.templateBrandTagline || '').trim();
}

function drawLuxuryBadge(
  ctx,
  {
    W,
    H,
    tpl,
    badgeText,
    badgeXPercent,
    badgeYPercent,
    accent,
    badgeTextColor,
    fontFamilyStack,
    align,
  }
) {
  const isBreakingStyle =
    tpl.badge?.style === 'breaking' ||
    tpl.category === 'عاجل' ||
    /(عاجل|طارئ|هام|مباشر|الآن|فوري)/.test(badgeText);

  const scaleFactor = Math.min(W, H) / 1080;

  ctx.save();
  ctx.direction = 'rtl';

  const badgeFontSize = Math.round((isBreakingStyle ? 44 : 34) * scaleFactor);
  ctx.font = `800 ${badgeFontSize}px ${fontFamilyStack}`;
  const textWidth = ctx.measureText(badgeText).width;

  const dotSpace = Math.round((isBreakingStyle ? 44 : 26) * scaleFactor);
  const padStart = Math.round((isBreakingStyle ? 34 : 28) * scaleFactor);
  const padEnd = Math.round((isBreakingStyle ? 36 : 30) * scaleFactor);
  const minW = Math.round((isBreakingStyle ? 228 : 176) * scaleFactor);
  const pillW = Math.min(W * 0.82, Math.max(minW, textWidth + dotSpace + padStart + padEnd));
  const pillH = Math.round((isBreakingStyle ? 82 : 66) * scaleFactor);
  const radius = Math.round((isBreakingStyle ? 22 : 18) * scaleFactor);

  const normY = Number.isFinite(Number(badgeYPercent))
    ? Math.max(2, Math.min(88, Number(badgeYPercent))) / 100
    : Number(tpl.badge?.y) || 0.065;
  const badgeY = Math.round(H * normY);

  let pillX;
  if (Number.isFinite(Number(badgeXPercent))) {
    const xRatio = Math.max(4, Math.min(96, Number(badgeXPercent))) / 100;
    if (align === 'center') pillX = Math.round(W * xRatio - pillW / 2);
    else if (align === 'left') pillX = Math.round(W * xRatio);
    else pillX = Math.round(W * xRatio - pillW);
  } else if (align === 'center') {
    pillX = Math.round((W - pillW) / 2);
  } else if (align === 'left') {
    pillX = Math.round(W * 0.08);
  } else {
    pillX = Math.round(W * (Number(tpl.badge?.x) || 0.92) - pillW);
  }

  pillX = Math.max(24, Math.min(W - pillW - 24, pillX));

  const badgeGrad = ctx.createLinearGradient(pillX, badgeY, pillX + pillW, badgeY + pillH);
  badgeGrad.addColorStop(0, shiftHexColor(accent, 1.14));
  badgeGrad.addColorStop(0.52, accent);
  badgeGrad.addColorStop(1, shiftHexColor(accent, 0.62));

  ctx.save();
  ctx.shadowColor = isBreakingStyle ? 'rgba(0, 0, 0, 0.42)' : 'rgba(0, 0, 0, 0.28)';
  ctx.shadowBlur = Math.round((isBreakingStyle ? 28 : 20) * scaleFactor);
  ctx.shadowOffsetY = Math.round((isBreakingStyle ? 10 : 7) * scaleFactor);
  drawRoundedRectPath(ctx, pillX, badgeY, pillW, pillH, radius);
  ctx.fillStyle = badgeGrad;
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRectPath(ctx, pillX, badgeY, pillW, pillH, radius);
  ctx.clip();
  const glossGrad = ctx.createLinearGradient(0, badgeY, 0, badgeY + pillH * 0.55);
  glossGrad.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
  glossGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glossGrad;
  ctx.fillRect(pillX, badgeY, pillW, pillH * 0.55);

  if (isBreakingStyle) {
    const sideBarW = Math.max(6, Math.round(9 * scaleFactor));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fillRect(pillX + pillW - sideBarW, badgeY, sideBarW, pillH);
  }
  ctx.restore();

  ctx.save();
  drawRoundedRectPath(ctx, pillX, badgeY, pillW, pillH, radius);
  ctx.lineWidth = isBreakingStyle ? 2.5 : 1.8;
  ctx.strokeStyle = isBreakingStyle ? 'rgba(255, 255, 255, 0.5)' : 'rgba(255, 255, 255, 0.32)';
  ctx.stroke();
  ctx.restore();

  const centerY = badgeY + pillH / 2;
  const dotX = pillX + pillW - Math.round((isBreakingStyle ? 34 : 26) * scaleFactor);

  if (isBreakingStyle) {
    ctx.beginPath();
    ctx.arc(dotX, centerY, 15 * scaleFactor, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(dotX, centerY, 10 * scaleFactor, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(dotX, centerY, 6 * scaleFactor, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(dotX, centerY, 5.5 * scaleFactor, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fill();
  }

  const textAreaRight = dotX - Math.round((isBreakingStyle ? 22 : 16) * scaleFactor);
  const textAreaLeft = pillX + padEnd * 0.65;
  const textCenterX = (textAreaLeft + textAreaRight) / 2;
  const maxInnerTextW = Math.max(80, textAreaRight - textAreaLeft);

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = badgeTextColor || '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, textCenterX, centerY + 2, maxInnerTextW);
  ctx.restore();

  ctx.restore();
}

/**
 * رسم طبقة شعار الموقع المستقل بموضع وحجم وشفافية وإطار قابل للتخصيص الكامل.
 */
async function drawSiteLogoLayer(ctx, { W, H, editorState }) {
  if (!editorState.showLogo) return;
  const logoUrl = String(editorState.logoSrc || resolveDefaultPublicLogoUrl()).trim();
  if (!logoUrl) return;

  const logoImg = await loadImageCached(logoUrl);
  if (!logoImg) return;

  const scaleFactor = Math.min(W, H) / 1080;
  const size = Math.round(
    Math.max(44, Math.min(280, Number(editorState.logoSize) || 108)) * scaleFactor
  );
  const xRatio = Math.max(4, Math.min(96, Number(editorState.logoXPercent ?? 11))) / 100;
  const yRatio = Math.max(4, Math.min(96, Number(editorState.logoYPercent ?? 10))) / 100;
  const opacity = Math.max(0.15, Math.min(1, (Number(editorState.logoOpacity ?? 100)) / 100));
  const shape = editorState.logoShape || 'rounded';

  const cx = Math.round(W * xRatio);
  const cy = Math.round(H * yRatio);
  const boxX = Math.round(cx - size / 2);
  const boxY = Math.round(cy - size / 2);

  ctx.save();
  ctx.globalAlpha = opacity;

  if (shape === 'circle' || shape === 'rounded') {
    const pad = Math.round(size * 0.12);
    const outerX = boxX - pad;
    const outerY = boxY - pad;
    const outerSize = size + pad * 2;
    const rad = shape === 'circle' ? outerSize / 2 : Math.round(outerSize * 0.24);

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    drawRoundedRectPath(ctx, outerX, outerY, outerSize, outerSize, rad);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.stroke();
    ctx.restore();

    ctx.save();
    drawRoundedRectPath(ctx, outerX, outerY, outerSize, outerSize, rad);
    ctx.clip();
    drawPhotoContain(ctx, logoImg, boxX, boxY, size, size);
    ctx.restore();
  } else {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    drawPhotoContain(ctx, logoImg, boxX, boxY, size, size);
  }

  ctx.restore();
}

/**
 * رسم طبقة العناوين الإضافية الحرة (يمكن إضافة عدة عناوين وتحديد موقع كل عنوان بدقة).
 */
function drawExtraTitleLayers(ctx, { W, H, extraTitles = [] }) {
  if (!Array.isArray(extraTitles) || extraTitles.length === 0) return;
  const scaleFactor = Math.min(W, H) / 1080;

  for (const rawItem of extraTitles) {
    const text = String(rawItem?.text || '').trim();
    if (!text) continue;

    const fontSize = Math.round(
      Math.max(18, Math.min(96, Number(rawItem.fontSize) || 38)) * scaleFactor
    );
    const lineH = Math.round(fontSize * 1.38);
    const fontStack = resolveFontStack(rawItem.fontFamily || 'Alexandria');
    const align = ['right', 'center', 'left'].includes(rawItem.align) ? rawItem.align : 'center';
    const xRatio = Math.max(4, Math.min(96, Number(rawItem.xPercent ?? 50))) / 100;
    const yRatio = Math.max(4, Math.min(94, Number(rawItem.yPercent ?? 44))) / 100;
    const maxW = Math.round(
      W * (Math.max(28, Math.min(92, Number(rawItem.maxWidthPercent) || 80)) / 100)
    );
    const anchorX = Math.round(W * xRatio);
    const anchorY = Math.round(H * yRatio);
    const color = String(rawItem.color || '#ffffff');
    const bgColor = String(rawItem.bgColor || 'none');

    ctx.save();
    ctx.direction = 'rtl';
    ctx.font = `800 ${fontSize}px ${fontStack}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';

    const lines = wrapArabicLines(ctx, text, maxW, 4);
    if (lines.length === 0) {
      ctx.restore();
      continue;
    }

    // رسم خلفية كبسولية أنيقة للعنوان الإضافي إذا تم اختيار لون خلفية
    if (bgColor && bgColor !== 'none' && bgColor !== 'transparent') {
      let maxMeasured = 0;
      for (const ln of lines) {
        maxMeasured = Math.max(maxMeasured, ctx.measureText(ln).width);
      }
      const padX = Math.round(22 * scaleFactor);
      const padY = Math.round(12 * scaleFactor);
      const boxW = Math.min(W - 36, maxMeasured + padX * 2);
      const boxH = lines.length * lineH + padY * 2 - Math.round(fontSize * 0.16);

      let boxX;
      if (align === 'center') boxX = Math.round(anchorX - boxW / 2);
      else if (align === 'left') boxX = Math.round(anchorX - padX);
      else boxX = Math.round(anchorX - boxW + padX);

      const boxY = Math.round(anchorY - padY);

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, Math.round(16 * scaleFactor));
      ctx.fillStyle = bgColor;
      ctx.fill();
      ctx.restore();
    } else {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 3;
    }

    ctx.fillStyle = color;
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i], anchorX, anchorY + i * lineH, maxW);
    }
    ctx.restore();
  }
}

/**
 * رسم القالب الكامل بدقة عالية على Canvas مع تطبيق جميع الطبقات وتعديلات المصمم لحظياً.
 */
export async function renderTemplateToCanvas(canvas, template, editorState = {}, photoSrc = '') {
  if (!(canvas instanceof HTMLCanvasElement)) return;

  const tpl = template || BUILTIN_TEMPLATES[0];
  const W = Math.max(480, Math.min(2400, Number(editorState.canvasWidth || tpl.width) || 1080));
  const H = Math.max(480, Math.min(2400, Number(editorState.canvasHeight || tpl.height) || 1080));

  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const scaleFactor = Math.min(W, H) / 1080;
  const theme = tpl.theme || {};
  const accent = editorState.accentColor || theme.accent || '#d91b3e';
  const textColor = editorState.textColor || theme.textColor || '#ffffff';
  const subtitleColor = theme.subtitleColor || textColor;
  const frameMode = editorState.photoFrame || tpl.photo?.mode || 'full';
  const overlayAlpha = Math.max(
    0,
    Math.min(1, Number(editorState.overlayOpacity ?? (tpl.photo?.overlayOpacity ?? 0.72) * 100) / 100)
  );

  // 1) الخلفية المتدرجة الأساسية
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, theme.background || '#16080f');
  bgGrad.addColorStop(1, theme.backgroundEnd || theme.background || '#470618');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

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
    const baseSide = Math.min(W, H);
    const size = Math.round(baseSide * (tpl.photo?.mode === 'circle' ? tpl.photo.w || 0.32 : 0.32));
    const cx = Math.round(W * (tpl.photo?.mode === 'circle' ? tpl.photo.x || 0.5 : 0.5));
    const cy = Math.round(H * (tpl.photo?.mode === 'circle' ? tpl.photo.y || 0.22 : 0.22));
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
      y: Math.round(H * 0.045),
      w: Math.round(W * 0.9),
      h: Math.round(H * 0.46),
      radius: Math.round(34 * scaleFactor),
      isCircle: false,
      borderWidth: 2,
    };
  } else if (frameMode === 'framed') {
    photoBox = {
      x: Math.round(W * 0.05),
      y: Math.round(H * 0.05),
      w: Math.round(W * 0.9),
      h: Math.round(H * 0.9),
      radius: Math.round(40 * scaleFactor),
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

    const overlayStyle = tpl.photo?.overlayStyle || 'bottom-gradient';
    if (overlayAlpha > 0 && frameMode !== 'circle') {
      if (overlayStyle === 'full-tint') {
        ctx.fillStyle = `rgba(18, 10, 16, ${overlayAlpha.toFixed(2)})`;
        ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
      } else if (overlayStyle !== 'none') {
        const ovGrad = ctx.createLinearGradient(
          0,
          photoBox.y + photoBox.h * 0.22,
          0,
          photoBox.y + photoBox.h
        );
        ovGrad.addColorStop(0, 'rgba(15, 8, 14, 0.04)');
        ovGrad.addColorStop(0.55, `rgba(15, 8, 14, ${(overlayAlpha * 0.58).toFixed(2)})`);
        ovGrad.addColorStop(1, `rgba(15, 8, 14, ${Math.min(0.95, overlayAlpha + 0.14).toFixed(2)})`);
        ctx.fillStyle = ovGrad;
        ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
      }
    }
    ctx.restore();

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

  // 3) رسم الشارة الفخمة البارزة (عاجل / تصريح / تقرير / حسب التخصيص)
  const fontFamilyStack = resolveFontStack(editorState.fontFamily || tpl.headline?.fontFamily);
  const showBadge = editorState.showBadge !== false;
  const badgeText = String(editorState.badgeText || '').trim();
  const textAlign = editorState.textAlign || tpl.headline?.align || 'right';

  if (showBadge && badgeText) {
    drawLuxuryBadge(ctx, {
      W,
      H,
      tpl,
      badgeText,
      badgeXPercent: editorState.badgeXPercent,
      badgeYPercent: editorState.badgeYPercent,
      accent,
      badgeTextColor: theme.badgeText || '#ffffff',
      fontFamilyStack,
      align: editorState.textAlign || tpl.badge?.align || 'right',
    });
  }

  // 4) رسم العنوان الرئيسي بتحكم كامل (الموضع الأفقي والعمودي X/Y، الحجم، المحاذاة، الخط، اللون)
  const headlineText =
    String(editorState.headlineText || '').trim() || 'اكتب عنوان الخبر ليظهر هنا مباشرة';
  const fontSize = Math.round(
    Math.max(24, Math.min(104, Number(editorState.fontSize) || 56)) * scaleFactor
  );
  const lineHeightPx = Math.round(fontSize * (Number(tpl.headline?.lineHeight) || 1.38));
  const maxTextW = Math.round(W * (Number(tpl.headline?.maxWidth) || 0.84));
  const startY = Math.round(
    (Math.max(8, Math.min(86, Number(editorState.textYPercent ?? 62))) / 100) * H
  );

  let anchorX;
  if (Number.isFinite(Number(editorState.textXPercent))) {
    anchorX = Math.round(
      (Math.max(6, Math.min(94, Number(editorState.textXPercent))) / 100) * W
    );
  } else if (textAlign === 'center') {
    anchorX = W / 2;
  } else if (textAlign === 'left') {
    anchorX = W * 0.08;
  } else {
    anchorX = W * 0.92;
  }

  ctx.save();
  ctx.direction = 'rtl';
  ctx.font = `800 ${fontSize}px ${fontFamilyStack}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = textAlign;

  const lines = wrapArabicLines(ctx, headlineText, maxTextW, tpl.headline?.maxLines || 4);

  if (tpl.headline?.accentBar && textAlign === 'right' && lines.length > 0) {
    const barH = Math.max(lineHeightPx, lines.length * lineHeightPx - 8);
    drawRoundedRectPath(
      ctx,
      Math.min(W - 18, anchorX + Math.round(16 * scaleFactor)),
      startY + 6,
      Math.max(7, Math.round(10 * scaleFactor)),
      barH,
      5
    );
    ctx.fillStyle = accent;
    ctx.fill();
  }

  const isLightText = textColor.toLowerCase() === '#ffffff' || textColor.toLowerCase() === '#fff';
  if (isLightText) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.44)';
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
    const subY =
      startY +
      Math.max(1, lines.length) * lineHeightPx +
      Math.round((Number(tpl.subtitle?.yOffset) || 24) * scaleFactor);
    if (subY < H - Math.round(84 * scaleFactor)) {
      ctx.save();
      ctx.direction = 'rtl';
      const subSize = Math.round((Number(tpl.subtitle?.fontSize) || 26) * scaleFactor);
      ctx.font = `700 ${subSize}px ${fontFamilyStack}`;
      ctx.textAlign = textAlign;
      ctx.textBaseline = 'top';
      ctx.fillStyle = subtitleColor;
      ctx.fillText(subtitleText, anchorX, subY, maxTextW);
      ctx.restore();
    }
  }

  // 6) طبقة العناوين الإضافية المتعددة بمواضعها الحرة X/Y
  drawExtraTitleLayers(ctx, {
    W,
    H,
    extraTitles: editorState.extraTitles,
  });

  // 7) طبقة شعار الموقع المستقل
  await drawSiteLogoLayer(ctx, { W, H, editorState });

  // 8) شريط الهوية الرسمي النقي في الأسفل («حجرية برس» فقط دون أي اسم أو رابط خارجي)
  if (editorState.showBrandBar !== false) {
    const brandName = resolveCleanPublicBrandName();
    const optionalTagline = resolveOptionalBrandTagline();
    const brandStyle = tpl.brandBar?.style || 'strip';

    ctx.save();
    ctx.direction = 'rtl';

    if (brandStyle === 'strip') {
      const stripH = Math.round(68 * scaleFactor);
      const stripGrad = ctx.createLinearGradient(0, H - stripH, W, H);
      stripGrad.addColorStop(0, shiftHexColor(accent, 0.72));
      stripGrad.addColorStop(0.5, accent);
      stripGrad.addColorStop(1, shiftHexColor(accent, 0.85));
      ctx.fillStyle = stripGrad;
      ctx.fillRect(0, H - stripH, W, stripH);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.fillRect(0, H - stripH, W, 2);

      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${Math.round(28 * scaleFactor)}px ${fontFamilyStack}`;
      ctx.textBaseline = 'middle';

      if (optionalTagline) {
        ctx.textAlign = 'right';
        ctx.fillText(brandName, W - Math.round(46 * scaleFactor), H - stripH / 2 + 1);
        ctx.font = `700 ${Math.round(22 * scaleFactor)}px ${fontFamilyStack}`;
        ctx.textAlign = 'left';
        ctx.globalAlpha = 0.92;
        ctx.fillText(optionalTagline, Math.round(46 * scaleFactor), H - stripH / 2 + 1);
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(brandName, W / 2, H - stripH / 2 + 1);
      }
    } else if (brandStyle === 'pill') {
      ctx.font = `800 ${Math.round(25 * scaleFactor)}px ${fontFamilyStack}`;
      const displayLabel = optionalTagline ? `${brandName}  •  ${optionalTagline}` : brandName;
      const measuredW = ctx.measureText(displayLabel).width;
      const pillW = Math.min(W * 0.72, Math.max(Math.round(220 * scaleFactor), measuredW + 76));
      const pillH = Math.round(52 * scaleFactor);
      const pillX = (W - pillW) / 2;
      const pillY = H - Math.round(76 * scaleFactor);

      const pillGrad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY + pillH);
      pillGrad.addColorStop(0, shiftHexColor(accent, 1.08));
      pillGrad.addColorStop(1, shiftHexColor(accent, 0.74));

      drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
      ctx.fillStyle = pillGrad;
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(displayLabel, W / 2, pillY + pillH / 2 + 1, pillW - 32);
    } else {
      ctx.fillStyle = textColor;
      ctx.globalAlpha = 0.82;
      ctx.font = `800 ${Math.round(24 * scaleFactor)}px ${fontFamilyStack}`;
      ctx.textBaseline = 'middle';
      if (optionalTagline) {
        ctx.textAlign = 'right';
        ctx.fillText(brandName, W - Math.round(52 * scaleFactor), H - Math.round(36 * scaleFactor));
        ctx.textAlign = 'left';
        ctx.font = `700 ${Math.round(21 * scaleFactor)}px ${fontFamilyStack}`;
        ctx.fillText(optionalTagline, Math.round(52 * scaleFactor), H - Math.round(36 * scaleFactor));
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(brandName, W / 2, H - Math.round(36 * scaleFactor));
      }
    }

    ctx.restore();
  }
}

// =============================================================================
// 7. أدوات التصدير: تحميل الصورة إلى الهاتف + مشاركتها عبر تطبيقات الجهاز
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

  await downloadCanvasImage(canvas, baseName);
  return { shared: false, downloaded: true };
}

// === END OF js/services/templates-service.js ===
