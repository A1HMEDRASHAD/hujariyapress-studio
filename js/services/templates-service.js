// =============================================================================
// المحرك المركزي السحابي للقوالب ومونتاج الصور (Canva + PixelLab Pro)
// استوديو حجرية برس (Hujariya Press)
// حفظ سحابي لقوالب الطبقات التشاركية (studioScene) + رفع تلقائي لصور R2
// حماية ذكية لحذف القوالب (حذف نهائي للمالك / إخفاء محلي للآخرين) + تذكّر الخط
// تحميل مباشر للملفات عبر Blob + توافق كامل مع شاشة designer.js والدفتر الجديد
// =============================================================================

import { COLLECTIONS, ORG_INFO } from '../config/constants.js';
import * as fb from '../config/firebase-config.js';
import { getState, isAdmin, isDeveloper } from '../core/state.js';
import { normalizeToDate } from '../core/ui.js';
import * as mediaService from './media-service.js';
import {
  ensureFontLoaded,
  fetchTemplatesPolicy,
  injectCustomFontsIntoDocument,
} from './system-service.js';

const TEMPLATES_COLLECTION = COLLECTIONS?.TEMPLATES || 'templates';
const DESIGNER_PROJECTS_COLLECTION = COLLECTIONS?.DESIGNER_PROJECTS || 'designerProjects';
const USER_PINNED_TPL_KEY = 'hp_user_pinned_templates_v1';
const USER_HIDDEN_TPL_KEY_PREFIX = 'hp_user_hidden_templates_v1_';
const USER_PREFERRED_FONT_KEY_PREFIX = 'hp_preferred_studio_font_v1_';
const LOCAL_PROJECTS_BACKUP_KEY = 'hp_designer_projects_v1';

// ذاكرة مؤقتة للصور والشعارات المفكوكة لسلاسة 60 إطار/ثانية عند السحب والتدوير باللمس
const decodedImageCache = new Map();
const MAX_IMAGE_CACHE_SIZE = 48;

function getCurrentActorUid() {
  const st = getState();
  return String(st.auth?.user?.uid || st.auth?.staff?.uid || 'anon').replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );
}

// =============================================================================
// 1. المقاسات القياسية، فلاتر الصور، وعقد JSON الخارجي لقوالب Gemini
// =============================================================================

export const TEMPLATE_SCHEMA_VERSION = '2.3';

export const CANVAS_SIZE_PRESETS = Object.freeze([
  { id: 'square', label: 'مربع 1:1', width: 1080, height: 1080 },
  { id: 'portrait', label: 'بورتريه 4:5', width: 1080, height: 1350 },
  { id: 'story', label: 'ستوري 9:16', width: 1080, height: 1920 },
  { id: 'wide', label: 'عريض 16:9', width: 1600, height: 900 },
  { id: 'yt-thumb', label: 'غلاف 1280×720', width: 1280, height: 720 },
  { id: 'banner', label: 'بانر 1500×500', width: 1500, height: 500 },
]);

export const PHOTO_FILTER_PRESETS = Object.freeze([
  {
    id: 'original',
    label: 'أصلي',
    values: {
      photoBrightness: 100,
      photoContrast: 100,
      photoSaturation: 100,
      photoGrayscale: 0,
      photoSepia: 0,
      photoBlur: 0,
      photoVignette: 0,
    },
  },
  {
    id: 'press-crisp',
    label: 'صحفي حاد',
    values: {
      photoBrightness: 104,
      photoContrast: 118,
      photoSaturation: 112,
      photoGrayscale: 0,
      photoSepia: 0,
      photoBlur: 0,
      photoVignette: 18,
    },
  },
  {
    id: 'cinematic-warm',
    label: 'سينمائي',
    values: {
      photoBrightness: 98,
      photoContrast: 116,
      photoSaturation: 115,
      photoGrayscale: 0,
      photoSepia: 18,
      photoBlur: 0,
      photoVignette: 34,
    },
  },
  {
    id: 'dramatic-dark',
    label: 'درامي',
    values: {
      photoBrightness: 86,
      photoContrast: 132,
      photoSaturation: 82,
      photoGrayscale: 15,
      photoSepia: 0,
      photoBlur: 0,
      photoVignette: 52,
    },
  },
  {
    id: 'press-bw',
    label: 'أبيض وأسود',
    values: {
      photoBrightness: 102,
      photoContrast: 128,
      photoSaturation: 0,
      photoGrayscale: 100,
      photoSepia: 0,
      photoBlur: 0,
      photoVignette: 28,
    },
  },
  {
    id: 'archive-sepia',
    label: 'أرشيفي',
    values: {
      photoBrightness: 96,
      photoContrast: 112,
      photoSaturation: 76,
      photoGrayscale: 10,
      photoSepia: 58,
      photoBlur: 0,
      photoVignette: 40,
    },
  },
  {
    id: 'bright-day',
    label: 'مشرق',
    values: {
      photoBrightness: 114,
      photoContrast: 108,
      photoSaturation: 118,
      photoGrayscale: 0,
      photoSepia: 0,
      photoBlur: 0,
      photoVignette: 0,
    },
  },
  {
    id: 'soft-focus',
    label: 'ضبابي ناعم',
    values: {
      photoBrightness: 92,
      photoContrast: 106,
      photoSaturation: 94,
      photoGrayscale: 0,
      photoSepia: 0,
      photoBlur: 4,
      photoVignette: 36,
    },
  },
]);

export const GEMINI_TEMPLATE_SPEC_PROMPT = `أريد منك تصميم قالب إخباري لاستوديو «حجرية برس» بصيغة JSON صالحة فقط (بدون أي شرح خارج كود JSON) وفق هذا العقد القياسي تماماً:
{
  "schemaVersion": "2.3",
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
    "defaultImageUrl": "",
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
    "size": 120,
    "opacity": 100,
    "shape": "none"
  },
  "brandBar": {
    "visible": true,
    "position": "bottom | top",
    "style": "strip | pill | minimal"
  }
}
صمّم لي الآن قالباً بالمواصفات التالية: `;

// =============================================================================
// 2. الخطوط العربية المتاحة + الذاكرة الذكية لآخر خط يستخدمه الصحفي
// =============================================================================

const BUILTIN_TEMPLATE_FONTS = Object.freeze([
  { id: 'Alexandria', label: 'الإسكندرية (عناوين قوية)', family: 'Alexandria, sans-serif', isCustom: false },
  { id: 'Almarai', label: 'المراعي (واضح وحديث)', family: 'Almarai, sans-serif', isCustom: false },
  { id: 'system-arabic', label: 'خط النظام الافتراضي', family: 'system-ui, -apple-system, sans-serif', isCustom: false },
]);

export function getAvailableTemplateFonts() {
  const customFonts = getState().settings?.fonts || [];
  if (customFonts.length > 0) {
    injectCustomFontsIntoDocument(customFonts);
  }

  const merged = [];

  // وضع الخطوط المرفوعة من الاستوديو أولاً لسهولة الوصول الفوري
  for (const item of customFonts) {
    if (!item || (!item.name && !item.family)) continue;
    const id = String(item.family || item.name).trim();
    if (!id || merged.some((f) => f.id === id)) continue;
    merged.push({
      id,
      label: String(item.label || item.name).trim(),
      family: `"${id}", Alexandria, Almarai, sans-serif`,
      url: item.url || '',
      isCustom: true,
    });
  }

  for (const builtin of BUILTIN_TEMPLATE_FONTS) {
    if (!merged.some((f) => f.id === builtin.id)) {
      merged.push({ ...builtin });
    }
  }

  return merged;
}

/**
 * استرجاع الخط المفضّل الذي اعتاد المستخدم اختياره في المحرر تلقائياً.
 */
export function getPreferredStudioFont() {
  const fonts = getAvailableTemplateFonts();
  const key = `${USER_PREFERRED_FONT_KEY_PREFIX}${getCurrentActorUid()}`;

  try {
    const saved = String(window.localStorage.getItem(key) || '').trim();
    if (saved && fonts.some((f) => f.id === saved)) {
      return saved;
    }
  } catch {
    // تجاهل قيود التخزين
  }

  return fonts[0]?.id || 'Alexandria';
}

/**
 * حفظ آخر خط اختاره المستخدم ليُعتمد تلقائياً في كل نص جديد يضيفه.
 */
export function setPreferredStudioFont(fontId) {
  const clean = String(fontId || '').trim();
  if (!clean) return '';

  const key = `${USER_PREFERRED_FONT_KEY_PREFIX}${getCurrentActorUid()}`;
  try {
    window.localStorage.setItem(key, clean);
  } catch {
    // تجاهل قيود التخزين
  }

  ensureFontLoaded(clean).catch(() => {});
  return clean;
}

/**
 * ضمان تحميل الخط المختار قبل الرسم على اللوحة.
 */
export async function ensureStudioFontReady(fontId) {
  const clean = String(fontId || '').trim();
  if (!clean) return true;
  return ensureFontLoaded(clean);
}

// =============================================================================
// 3. حزمة القوالب الأساسية المدمجة (تبقى متاحة لشاشة designer.js فقط ولا تُفرض على الدفتر)
// =============================================================================

export const BUILTIN_TEMPLATES = Object.freeze([
  {
    id: 'tpl-breaking-crimson',
    schemaVersion: '2.3',
    source: 'builtin',
    templateMode: 'legacy',
    name: 'عاجل — قرمزي',
    category: 'عاجل',
    tags: ['عاجل', 'خبر سريع', 'طارئ', 'هام', 'قرمزي', 'حجرية برس'],
    description: 'قالب الأخبار العاجلة الرسمي بشارة عاجل فخمة وبارزة وتدرّج سفلي لقراءة فورية.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#d91b3e', '#7a0920'],
    thumbImageUrl: '',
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
      defaultImageUrl: '',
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
      x: 0.12,
      y: 0.1,
      size: 120,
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
    id: 'tpl-quote-portrait',
    schemaVersion: '2.3',
    source: 'builtin',
    templateMode: 'legacy',
    name: 'بطاقة تصريح',
    category: 'بطاقة',
    tags: ['بطاقة', 'تصريح', 'اقتباس', 'شخصية', 'كارت', 'مقولة', 'بورتريه'],
    description: 'بطاقة شخصية نهارية قرمزية فاتحة بإطار صورة دائري أنيق لإبراز التصريحات والمقولات.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#e11d48', '#9f1239'],
    thumbImageUrl: '',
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
      defaultImageUrl: '',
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
      x: 0.12,
      y: 0.09,
      size: 112,
      opacity: 100,
      shape: 'none',
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'pill',
    },
  },
  {
    id: 'tpl-report-feature',
    schemaVersion: '2.3',
    source: 'builtin',
    templateMode: 'legacy',
    name: 'غلاف تقرير خاص',
    category: 'تقرير',
    tags: ['تقرير', 'تحقيق', 'ملف', 'قضية', 'غلاف', 'مقال', 'قصة'],
    description: 'غلاف صحفي أنيق للتقارير والتحقيقات ببطاقة صورة علوية ومساحة نصية واضحة.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#334155', '#0f172a'],
    thumbImageUrl: '',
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
      defaultImageUrl: '',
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
      size: 112,
      opacity: 100,
      shape: 'none',
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'minimal',
    },
  },
  {
    id: 'tpl-field-pulse',
    schemaVersion: '2.3',
    source: 'builtin',
    templateMode: 'legacy',
    name: 'نبض الميدان',
    category: 'ميداني',
    tags: ['ميداني', 'تغطية', 'الحجرية', 'تعز', 'التربة', 'صورة', 'خبر'],
    description: 'إطار ميداني بحدود ناعمة يبرز الصورة الميدانية مع عنوان سفلي محكم.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#0f766e', '#115e59'],
    thumbImageUrl: '',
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
      defaultImageUrl: '',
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
      size: 112,
      opacity: 100,
      shape: 'none',
    },
    brandBar: {
      visible: true,
      position: 'bottom',
      style: 'minimal',
    },
  },
  {
    id: 'tpl-official-statement',
    schemaVersion: '2.3',
    source: 'builtin',
    templateMode: 'legacy',
    name: 'بيان وتنويه',
    category: 'بيان',
    tags: ['بيان', 'تنويه', 'تعميم', 'إعلان', 'بلاغ', 'رسمي', 'نعي', 'تهنئة'],
    description: 'قالب نصي فائق النظافة للبيانات والتنويهات العاجلة يعمل ببراعة حتى بدون صورة.',
    isPinned: false,
    adminPinned: false,
    width: 1080,
    height: 1080,
    thumbGradient: ['#e11d48', '#881337'],
    thumbImageUrl: '',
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
      defaultImageUrl: '',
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
      x: 0.12,
      y: 0.09,
      size: 112,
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
    id: 'tpl-blank-canvas',
    schemaVersion: '2.3',
    source: 'builtin',
    templateMode: 'legacy',
    name: 'لوحة حرة (PixelLab)',
    category: 'تصميم حر',
    tags: ['حر', 'فارغ', 'بيكس لاب', 'كانفا', 'مفرغ', 'تصميم', 'مخصص'],
    description: 'مساحة تصميم حرة نظيفة للبدء من الصفر بالصور المفرغة والأشكال والنصوص.',
    isPinned: true,
    adminPinned: true,
    width: 1080,
    height: 1080,
    thumbGradient: ['#1e161d', '#4c0519'],
    thumbImageUrl: '',
    theme: {
      background: '#ffffff',
      backgroundEnd: '#f8fafc',
      accent: '#d91b3e',
      accentSecondary: '#f43f5e',
      textColor: '#1e161d',
      subtitleColor: '#64748b',
      badgeBg: '#d91b3e',
      badgeText: '#ffffff',
    },
    photo: {
      mode: 'full',
      defaultImageUrl: '',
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
      defaultText: '',
      style: 'editorial',
      x: 0.92,
      y: 0.065,
      align: 'right',
    },
    headline: {
      x: 0.5,
      y: 0.44,
      maxWidth: 0.84,
      align: 'center',
      fontFamily: 'Alexandria',
      fontSize: 58,
      lineHeight: 1.38,
      maxLines: 4,
      accentBar: false,
    },
    subtitle: {
      defaultText: '',
      yOffset: 24,
      fontSize: 26,
    },
    logo: {
      visible: false,
      x: 0.12,
      y: 0.1,
      size: 120,
      opacity: 100,
      shape: 'none',
    },
    brandBar: {
      visible: false,
      position: 'bottom',
      style: 'minimal',
    },
  },
]);

// =============================================================================
// 4. محرك الترقية السحابية للوسائط (رفع تلقائي لـ blob:/data: إلى Cloudflare R2)
// =============================================================================

function isLocalVolatileSrc(src) {
  const s = String(src || '').trim();
  return s.startsWith('blob:') || s.startsWith('data:');
}

function isRemoteOrStaticSrc(src) {
  const s = String(src || '').trim();
  return /^https?:\/\//i.test(s) || s.startsWith('./') || s.startsWith('/');
}

async function uploadLocalImageUrlToR2(
  src,
  { folder = 'designer/assets', preserveAlpha = false, maxSide = 2000 } = {}
) {
  const clean = String(src || '').trim();
  if (!clean) return '';
  if (isRemoteOrStaticSrc(clean)) return clean;
  if (!isLocalVolatileSrc(clean)) return clean;

  if (typeof mediaService.uploadCanvasImage !== 'function') {
    throw new Error('خدمة رفع الوسائط السحابية (R2) غير متاحة حالياً.');
  }

  const img = await loadImageCached(clean);
  if (!img) {
    throw new Error('تعذّرت قراءة إحدى الصور المحلية قبل رفعها للسحابة.');
  }

  const iw = img.naturalWidth || img.width || 1080;
  const ih = img.naturalHeight || img.height || 1080;
  const ratio = Math.min(1, maxSide / Math.max(iw, ih));
  const w = Math.max(1, Math.round(iw * ratio));
  const h = Math.max(1, Math.round(ih * ratio));

  const offscreen = document.createElement('canvas');
  offscreen.width = w;
  offscreen.height = h;
  const ctx = offscreen.getContext('2d');
  if (!ctx) throw new Error('تعذّر تجهيز الصورة للرفع السحابي.');
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const ext = preserveAlpha ? 'png' : 'webp';
  const uploaded = await mediaService.uploadCanvasImage(offscreen, {
    folder,
    fileName: `asset-${Date.now().toString(36)}.${ext}`,
    mimeType: preserveAlpha ? 'image/png' : 'image/webp',
    quality: 0.92,
  });

  offscreen.width = 0;
  offscreen.height = 0;

  if (!uploaded?.url) {
    throw new Error('لم يُرجع الجسر السحابي رابطاً دائماً للصورة المرفوعة.');
  }
  return uploaded.url;
}

/**
 * توليد ورفع صورة معاينة مصغّرة (520px) للتصميم إلى R2 لعرضها في المشاريع والقوالب.
 */
export async function uploadDesignerThumbnail(canvas, { folder = 'designer/thumbs' } = {}) {
  if (!(canvas instanceof HTMLCanvasElement)) return '';
  if (typeof mediaService.uploadCanvasImage !== 'function') return '';

  try {
    const maxSide = 520;
    const scale = Math.min(1, maxSide / Math.max(canvas.width || 1, canvas.height || 1));
    const tw = Math.max(60, Math.round((canvas.width || 520) * scale));
    const th = Math.max(60, Math.round((canvas.height || 520) * scale));

    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = tw;
    thumbCanvas.height = th;
    const tctx = thumbCanvas.getContext('2d');
    if (!tctx) return '';
    tctx.drawImage(canvas, 0, 0, tw, th);

    const up = await mediaService.uploadCanvasImage(thumbCanvas, {
      folder,
      fileName: `thumb-${Date.now().toString(36)}.webp`,
      mimeType: 'image/webp',
      quality: 0.84,
    });
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
    return String(up?.url || '').trim();
  } catch {
    return '';
  }
}

/**
 * تحويل جميع صور التصميم المحلية (الخلفية + الشعار + الملصقات المفرغة) إلى روابط دائمة في R2.
 */
export async function hydrateDesignerAssetsToCloud(editorState = {}, photoSrc = '') {
  const nextState = JSON.parse(JSON.stringify(editorState || {}));
  let uploadedCount = 0;

  let nextPhotoUrl = String(photoSrc || '').trim();
  if (isLocalVolatileSrc(nextPhotoUrl)) {
    nextPhotoUrl = await uploadLocalImageUrlToR2(nextPhotoUrl, {
      folder: 'designer/backgrounds',
      preserveAlpha: false,
      maxSide: 2200,
    });
    uploadedCount += 1;
  }

  if (nextState.showLogo && isLocalVolatileSrc(nextState.logoSrc)) {
    nextState.logoSrc = await uploadLocalImageUrlToR2(nextState.logoSrc, {
      folder: 'designer/logos',
      preserveAlpha: true,
      maxSide: 1200,
    });
    uploadedCount += 1;
  }

  if (Array.isArray(nextState.extraImages) && nextState.extraImages.length > 0) {
    for (const imgLayer of nextState.extraImages) {
      if (imgLayer && isLocalVolatileSrc(imgLayer.src)) {
        imgLayer.src = await uploadLocalImageUrlToR2(imgLayer.src, {
          folder: 'designer/layers',
          preserveAlpha: true,
          maxSide: 1600,
        });
        uploadedCount += 1;
      }
    }
  }

  return {
    photoUrl: nextPhotoUrl,
    editorState: nextState,
    uploadedCount,
  };
}

/**
 * رفع كل الصور المحلية داخل مشهد الدفتر التشاركي (studioScene) إلى R2 مع حفظ الشفافية PNG.
 */
export async function hydrateStudioSceneAssetsToCloud(scene = {}) {
  const nextScene = JSON.parse(JSON.stringify(scene || {}));
  let uploadedCount = 0;

  if (nextScene.background && isLocalVolatileSrc(nextScene.background.imageUrl)) {
    nextScene.background.imageUrl = await uploadLocalImageUrlToR2(
      nextScene.background.imageUrl,
      {
        folder: 'templates/backgrounds',
        preserveAlpha: true,
        maxSide: 2200,
      }
    );
    uploadedCount += 1;
  }

  if (Array.isArray(nextScene.layers)) {
    for (const layer of nextScene.layers) {
      if (!layer || !layer.src) continue;
      if (isLocalVolatileSrc(layer.src)) {
        layer.src = await uploadLocalImageUrlToR2(layer.src, {
          folder: 'templates/layers',
          preserveAlpha: true,
          maxSide: 2200,
        });
        uploadedCount += 1;
      }
    }
  }

  return { scene: nextScene, uploadedCount };
}

// =============================================================================
// 5. إدارة القوالب السحابية، قوالب الطبقات التشاركية، وحماية الحذف الذكية
// =============================================================================

async function resolveEffectiveTemplatesPolicy() {
  const fromState = getState().settings?.templatesPolicy;
  if (fromState && Array.isArray(fromState.hiddenBuiltinIds)) {
    return {
      cloudOnly: Boolean(fromState.cloudOnly),
      hiddenBuiltinIds: fromState.hiddenBuiltinIds.map(String),
    };
  }

  try {
    const fetched = await fetchTemplatesPolicy();
    return {
      cloudOnly: Boolean(fetched?.cloudOnly),
      hiddenBuiltinIds: Array.isArray(fetched?.hiddenBuiltinIds)
        ? fetched.hiddenBuiltinIds.map(String)
        : [],
    };
  } catch {
    return { cloudOnly: false, hiddenBuiltinIds: [] };
  }
}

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

export function getUserHiddenTemplateIds() {
  const key = `${USER_HIDDEN_TPL_KEY_PREFIX}${getCurrentActorUid()}`;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((id) => String(id)) : [];
  } catch {
    return [];
  }
}

export function hideTemplateForCurrentUser(templateId) {
  const id = String(templateId || '').trim();
  if (!id) return false;
  const key = `${USER_HIDDEN_TPL_KEY_PREFIX}${getCurrentActorUid()}`;
  const set = new Set(getUserHiddenTemplateIds());
  set.add(id);
  try {
    window.localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // تجاهل قيود التخزين
  }
  return true;
}

export function restoreUserHiddenTemplates() {
  const key = `${USER_HIDDEN_TPL_KEY_PREFIX}${getCurrentActorUid()}`;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // تجاهل
  }
  return true;
}

/**
 * تحديد ما إذا كان العضو الحالي يملك الحذف السحابي النهائي للقالب (المالك أو الإدارة/المطور فقط).
 */
export function canDeleteTemplatePermanently(template, state = getState()) {
  if (!template || template.source === 'builtin') return false;
  if (isDeveloper(state) || isAdmin(state)) return true;
  const uid = String(state.auth?.user?.uid || state.auth?.staff?.uid || '').trim();
  const ownerUid = String(template.createdByUid || '').trim();
  return Boolean(uid && ownerUid && uid === ownerUid);
}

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

  const hasStudioScene = Boolean(
    obj.studioScene &&
      typeof obj.studioScene === 'object' &&
      Array.isArray(obj.studioScene.layers)
  );

  const width = Math.max(
    320,
    Math.min(3000, Number(obj.width || obj.studioScene?.width) || 1080)
  );
  const height = Math.max(
    320,
    Math.min(3000, Number(obj.height || obj.studioScene?.height) || 1080)
  );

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

  const defaultPhotoUrl = String(
    photo.defaultImageUrl || obj.defaultPhotoUrl || obj.imageUrl || ''
  ).trim();

  const normalizedExtraTitles = Array.isArray(obj.presetExtraTitles)
    ? obj.presetExtraTitles.slice(0, 10).map((t) => createExtraTitleLayer(t))
    : [];
  const normalizedExtraImages = Array.isArray(obj.presetExtraImages)
    ? obj.presetExtraImages
        .slice(0, 8)
        .filter((im) => im && isRemoteOrStaticSrc(im.src))
        .map((im) => createExtraImageLayer(im))
    : [];
  const normalizedExtraShapes = Array.isArray(obj.presetExtraShapes)
    ? obj.presetExtraShapes.slice(0, 10).map((sh) => createExtraShapeLayer(sh))
    : [];

  const templateMode = hasStudioScene
    ? 'scene'
    : obj.templateMode === 'image'
    ? 'image'
    : 'legacy';

  return {
    id: String(obj.id || '').trim() || `tpl-custom-${Date.now().toString(36)}`,
    schemaVersion: String(obj.schemaVersion || TEMPLATE_SCHEMA_VERSION),
    source: obj.source === 'builtin' ? 'builtin' : 'custom',
    templateMode,
    name: name.slice(0, 64),
    category: String(obj.category || 'عام').trim().slice(0, 32),
    tags: Array.isArray(obj.tags)
      ? obj.tags.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 14)
      : [String(obj.category || 'قالب')],
    description: String(obj.description || '').trim().slice(0, 220),
    isPinned: Boolean(obj.isPinned),
    adminPinned: Boolean(obj.adminPinned || obj.isPinned),
    width,
    height,
    thumbGradient:
      Array.isArray(obj.thumbGradient) && obj.thumbGradient.length >= 2
        ? [String(obj.thumbGradient[0]), String(obj.thumbGradient[1])]
        : [String(theme.accent || '#e11d48'), String(theme.backgroundEnd || '#4c0519')],
    thumbImageUrl: String(obj.thumbImageUrl || '').trim(),
    imageUrl: String(obj.imageUrl || defaultPhotoUrl || obj.thumbImageUrl || '').trim(),
    studioScene: hasStudioScene ? obj.studioScene : null,
    createdByUid: String(obj.createdByUid || '').trim(),
    createdByName: String(obj.createdByName || '').trim(),
    updatedByUid: String(obj.updatedByUid || '').trim(),
    updatedByName: String(obj.updatedByName || '').trim(),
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
      defaultImageUrl: defaultPhotoUrl,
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
      defaultText:
        badge.defaultText !== undefined
          ? String(badge.defaultText).slice(0, 42)
          : String(obj.category || 'حجرية برس').slice(0, 42),
      style: badge.style === 'breaking' ? 'breaking' : 'editorial',
      x: Number.isFinite(Number(badge.x)) ? Number(badge.x) : 0.92,
      y: Number.isFinite(Number(badge.y)) ? Number(badge.y) : 0.065,
      align: allowedAlign.has(badge.align) ? badge.align : 'right',
    },
    headline: {
      x: Number.isFinite(Number(headline.x)) ? Number(headline.x) : 0.92,
      y: Number.isFinite(Number(headline.y)) ? Number(headline.y) : 0.62,
      maxWidth: Math.max(0.3, Math.min(0.96, Number(headline.maxWidth) || 0.84)),
      align: allowedAlign.has(headline.align) ? headline.align : 'right',
      fontFamily: String(headline.fontFamily || 'Alexandria'),
      fontSize: Math.max(14, Math.min(220, Number(headline.fontSize) || 56)),
      lineHeight: Math.max(0.9, Math.min(2.2, Number(headline.lineHeight) || 1.38)),
      maxLines: Math.max(1, Math.min(10, Number(headline.maxLines) || 5)),
      accentBar: headline.accentBar !== false,
    },
    subtitle: {
      defaultText:
        subtitle.defaultText !== undefined
          ? String(subtitle.defaultText).slice(0, 100)
          : ORG_INFO.defaultAuthorName,
      yOffset: Number.isFinite(Number(subtitle.yOffset)) ? Number(subtitle.yOffset) : 28,
      fontSize: Math.max(14, Math.min(64, Number(subtitle.fontSize) || 26)),
    },
    logo: {
      visible: Boolean(logo.visible),
      src: String(logo.src || '').trim(),
      x: Number.isFinite(Number(logo.x)) ? Number(logo.x) : 0.12,
      y: Number.isFinite(Number(logo.y)) ? Number(logo.y) : 0.1,
      size: Math.max(36, Math.min(900, Number(logo.size) || 120)),
      opacity: Math.max(10, Math.min(100, Number(logo.opacity) || 100)),
      shape: allowedLogoShapes.has(logo.shape) ? logo.shape : 'none',
    },
    brandBar: {
      visible: brandBar.visible !== false,
      position: brandBar.position === 'top' ? 'top' : 'bottom',
      style: String(brandBar.style || 'strip'),
    },
    presetExtraTitles: normalizedExtraTitles,
    presetExtraImages: normalizedExtraImages,
    presetExtraShapes: normalizedExtraShapes,
  };
}

export function exportTemplateJsonFromState(template, editorState = {}, meta = {}) {
  const base = template || BUILTIN_TEMPLATES[0];
  const name = String(meta.name || `${base.name} — مخصّص`).trim().slice(0, 64);
  const category = String(meta.category || base.category || 'عام').trim().slice(0, 32);

  return validateAndNormalizeTemplateJson({
    schemaVersion: TEMPLATE_SCHEMA_VERSION,
    name,
    category,
    tags: Array.isArray(meta.tags) && meta.tags.length > 0 ? meta.tags : base.tags || [category],
    description: String(
      meta.description || base.description || 'قالب مخصّص معتمد من استوديو التصميم'
    ).trim(),
    isPinned: Boolean(meta.isPinned),
    width: Number(editorState.canvasWidth || base.width) || 1080,
    height: Number(editorState.canvasHeight || base.height) || 1080,
    thumbGradient: [
      editorState.accentColor || base.theme?.accent || '#d91b3e',
      editorState.bgColorEnd || base.theme?.backgroundEnd || '#470618',
    ],
    thumbImageUrl: String(meta.thumbImageUrl || '').trim(),
    theme: {
      background: editorState.bgColorStart || base.theme?.background || '#16080f',
      backgroundEnd: editorState.bgColorEnd || base.theme?.backgroundEnd || '#470618',
      accent: editorState.accentColor || base.theme?.accent || '#d91b3e',
      accentSecondary: base.theme?.accentSecondary || '#f43f5e',
      textColor: editorState.textColor || base.theme?.textColor || '#ffffff',
      subtitleColor: editorState.subtitleColor || base.theme?.subtitleColor || '#ffe4e6',
      badgeBg: editorState.accentColor || base.theme?.badgeBg || '#d91b3e',
      badgeText: base.theme?.badgeText || '#ffffff',
    },
    photo: {
      ...(base.photo || {}),
      mode: editorState.photoFrame || base.photo?.mode || 'full',
      defaultImageUrl: String(
        meta.defaultPhotoUrl || base.photo?.defaultImageUrl || ''
      ).trim(),
      overlayOpacity: Math.max(0, Math.min(1, Number(editorState.overlayOpacity ?? 72) / 100)),
      overlayStyle: editorState.overlayStyle || base.photo?.overlayStyle || 'bottom-gradient',
    },
    badge: {
      defaultText: editorState.showBadge === false ? '' : editorState.badgeText ?? '',
      style:
        editorState.badgeStyle === 'breaking' || editorState.badgeStyle === 'editorial'
          ? editorState.badgeStyle
          : base.badge?.style || 'editorial',
      x: Math.max(0.03, Math.min(0.97, Number(editorState.badgeXPercent ?? 92) / 100)),
      y: Math.max(0.02, Math.min(0.92, Number(editorState.badgeYPercent ?? 6.5) / 100)),
      align: editorState.textAlign || base.badge?.align || 'right',
    },
    headline: {
      ...(base.headline || {}),
      x: Math.max(0.03, Math.min(0.97, Number(editorState.textXPercent ?? 92) / 100)),
      y: Math.max(0.03, Math.min(0.92, Number(editorState.textYPercent ?? 62) / 100)),
      align: editorState.textAlign || base.headline?.align || 'right',
      fontFamily: editorState.fontFamily || base.headline?.fontFamily || 'Alexandria',
      fontSize: Number(editorState.fontSize) || 56,
      lineHeight: Number(editorState.headlineLineHeight) || base.headline?.lineHeight || 1.38,
      accentBar: editorState.showAccentBar !== false,
    },
    subtitle: {
      defaultText: editorState.subtitleText ?? base.subtitle?.defaultText ?? '',
      yOffset: base.subtitle?.yOffset || 28,
      fontSize: base.subtitle?.fontSize || 26,
    },
    logo: {
      visible: Boolean(editorState.showLogo),
      src: isRemoteOrStaticSrc(editorState.logoSrc) ? editorState.logoSrc : '',
      x: Math.max(0.03, Math.min(0.97, Number(editorState.logoXPercent ?? 12) / 100)),
      y: Math.max(0.03, Math.min(0.97, Number(editorState.logoYPercent ?? 10) / 100)),
      size: Number(editorState.logoSize) || 120,
      opacity: Number(editorState.logoOpacity) || 100,
      shape: editorState.logoShape || 'none',
    },
    brandBar: {
      visible: editorState.showBrandBar !== false,
      position: base.brandBar?.position || 'bottom',
      style: editorState.brandBarStyle || base.brandBar?.style || 'strip',
    },
    presetExtraTitles: Array.isArray(editorState.extraTitles) ? editorState.extraTitles : [],
    presetExtraImages: Array.isArray(editorState.extraImages) ? editorState.extraImages : [],
    presetExtraShapes: Array.isArray(editorState.extraShapes) ? editorState.extraShapes : [],
  });
}

/**
 * جلب القوالب السحابية (مع خيار excludeBuiltins للدفتر الجديد لإلغاء أي قالب احتياطي إجباري).
 */
export async function listStudioTemplates({
  includeHiddenBuiltins = false,
  excludeBuiltins = false,
  includeHiddenByUser = false,
} = {}) {
  const userPinnedSet = new Set(getUserPinnedTemplateIds());
  const userHiddenSet = includeHiddenByUser ? new Set() : new Set(getUserHiddenTemplateIds());
  const customList = [];

  const [policy] = await Promise.all([
    includeHiddenBuiltins || excludeBuiltins
      ? Promise.resolve({ cloudOnly: excludeBuiltins, hiddenBuiltinIds: [] })
      : resolveEffectiveTemplatesPolicy(),
    (async () => {
      try {
        const colRef = fb.collection(fb.db, TEMPLATES_COLLECTION);
        let snap;
        try {
          snap = await fb.getDocs(fb.query(colRef, fb.orderBy('updatedAt', 'desc'), fb.limit(90)));
        } catch {
          snap = await fb.getDocs(fb.query(colRef, fb.limit(90)));
        }

        for (const d of snap.docs) {
          try {
            const raw = { id: d.id, ...(d.data() || {}), source: 'custom' };
            const normalized = validateAndNormalizeTemplateJson(raw);
            normalized.id = d.id;
            customList.push(normalized);
          } catch {
            // تجاهل السجلات التالفة
          }
        }
      } catch {
        // استمرار العمل بسلاسة عند عدم توفر اتصال
      }
    })(),
  ]);

  let visibleBuiltins = excludeBuiltins ? [] : BUILTIN_TEMPLATES.map((t) => ({ ...t }));

  if (!excludeBuiltins && !includeHiddenBuiltins) {
    if (policy.cloudOnly) {
      visibleBuiltins = [];
    } else if (policy.hiddenBuiltinIds.length > 0) {
      const hiddenSet = new Set(policy.hiddenBuiltinIds);
      visibleBuiltins = visibleBuiltins.filter((t) => !hiddenSet.has(t.id));
    }
  }

  const combined = [...customList, ...visibleBuiltins]
    .filter((tpl) => !userHiddenSet.has(tpl.id))
    .map((tpl) => {
      const userPinned = userPinnedSet.has(tpl.id);
      return {
        ...tpl,
        userPinned,
        isPinned: Boolean(tpl.adminPinned || tpl.isPinned || userPinned),
        canDeletePermanently: canDeleteTemplatePermanently(tpl),
      };
    });

  combined.sort((a, b) => {
    const scoreA =
      (a.templateMode === 'scene' ? 2 : 0) +
      (a.source === 'custom' ? 1 : 0) +
      (a.adminPinned ? 2 : 0) +
      (a.userPinned ? 1 : 0);
    const scoreB =
      (b.templateMode === 'scene' ? 2 : 0) +
      (b.source === 'custom' ? 1 : 0) +
      (b.adminPinned ? 2 : 0) +
      (b.userPinned ? 1 : 0);
    return scoreB - scoreA;
  });

  return combined;
}

/**
 * حفظ قالب مخصّص سحابياً في Firestore مع رفع تلقائي لأي صورة خلفية أو معاينة إلى R2.
 */
export async function saveCustomTemplate(
  templateInput,
  { templateId = '', photoSrc = '', canvas = null } = {}
) {
  const normalized = validateAndNormalizeTemplateJson(templateInput);
  const state = getState();
  const uid = state.auth?.user?.uid || '';
  const actorName =
    state.auth?.staff?.displayName || state.auth?.user?.displayName || ORG_INFO.defaultAuthorName;

  const candidatePhoto = String(photoSrc || normalized.photo?.defaultImageUrl || '').trim();
  if (candidatePhoto) {
    if (isLocalVolatileSrc(candidatePhoto)) {
      normalized.photo.defaultImageUrl = await uploadLocalImageUrlToR2(candidatePhoto, {
        folder: 'templates/backgrounds',
        preserveAlpha: true,
        maxSide: 2200,
      });
    } else if (isRemoteOrStaticSrc(candidatePhoto)) {
      normalized.photo.defaultImageUrl = candidatePhoto;
    }
  }

  if (canvas instanceof HTMLCanvasElement && !normalized.thumbImageUrl) {
    normalized.thumbImageUrl = await uploadDesignerThumbnail(canvas, {
      folder: 'templates/thumbs',
    });
  }

  const payload = {
    ...normalized,
    source: 'custom',
    updatedByUid: uid,
    updatedByName: actorName,
    updatedAt: fb.serverTimestamp(),
  };
  delete payload.id;

  try {
    if (templateId) {
      await fb.updateDoc(fb.doc(fb.db, TEMPLATES_COLLECTION, templateId), payload);
      return { ...normalized, id: templateId };
    }

    payload.createdByUid = uid;
    payload.createdByName = actorName;
    payload.createdAt = fb.serverTimestamp();
    const ref = await fb.addDoc(fb.collection(fb.db, TEMPLATES_COLLECTION), payload);
    return { ...normalized, id: ref.id, createdByUid: uid, createdByName: actorName };
  } catch (err) {
    const code = String(err?.code || '');
    if (code.includes('permission-denied')) {
      throw new Error(
        'رفض Firestore حفظ القالب بسبب قواعد الأمان (Rules). حدّث قواعد مجموعة templates ثم أعد المحاولة.'
      );
    }
    throw err;
  }
}

/**
 * نشر قالب طبقات تشاركي بأسلوب Canva من المرحلة 3 في الدفتر (مع حفظ الأقفال والتدرجات والصور في R2).
 */
export async function saveNotebookStudioTemplate({
  templateId = '',
  name = '',
  category = 'قالب تشاركي',
  tags = [],
  description = '',
  isPinned = false,
  scene = null,
  canvas = null,
} = {}) {
  const cleanName = String(name || '').trim().slice(0, 64);
  if (!cleanName) {
    throw new Error('اكتب اسماً واضحاً للقالب قبل نشره للفريق.');
  }
  if (!scene || typeof scene !== 'object' || !Array.isArray(scene.layers)) {
    throw new Error('بيانات مشهد القالب غير صالحة.');
  }

  const state = getState();
  const uid = state.auth?.user?.uid || '';
  const actorName =
    state.auth?.staff?.displayName || state.auth?.user?.displayName || ORG_INFO.defaultAuthorName;

  if (!uid) {
    throw new Error('يجب تسجيل الدخول لنشر القالب للجميع.');
  }

  // 1) رفع أي صور محلية داخل الخلفية أو الطبقات إلى R2 مع الحفاظ على شفافية PNG
  const hydrated = await hydrateStudioSceneAssetsToCloud(scene);

  // 2) توليد ورفع صورة معاينة مصغّرة للقالب
  const thumbImageUrl =
    canvas instanceof HTMLCanvasElement
      ? await uploadDesignerThumbnail(canvas, { folder: 'templates/thumbs' })
      : '';

  const bgStart = hydrated.scene.background?.colorStart || '#e11d48';
  const bgEnd = hydrated.scene.background?.colorEnd || '#4c0519';

  const cleanTags = Array.isArray(tags)
    ? tags.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 12)
    : String(tags || '')
        .split(/[,،\n]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12);

  const normalized = validateAndNormalizeTemplateJson({
    name: cleanName,
    category: String(category || 'قالب تشاركي').trim().slice(0, 32),
    tags: cleanTags.length > 0 ? cleanTags : [cleanName, category],
    description: String(description || 'قالب تشاركي بطبقات مقفلة وقابلة للتعديل').trim(),
    isPinned: Boolean(isPinned),
    adminPinned: Boolean(isPinned && (isDeveloper(state) || isAdmin(state))),
    width: Number(hydrated.scene.width) || 1080,
    height: Number(hydrated.scene.height) || 1080,
    thumbGradient: [bgStart, bgEnd],
    thumbImageUrl,
    imageUrl: thumbImageUrl || hydrated.scene.background?.imageUrl || '',
    templateMode: 'scene',
    studioScene: hydrated.scene,
    createdByUid: uid,
    createdByName: actorName,
  });

  const payload = {
    ...normalized,
    source: 'custom',
    templateMode: 'scene',
    studioScene: hydrated.scene,
    thumbImageUrl,
    updatedByUid: uid,
    updatedByName: actorName,
    updatedAt: fb.serverTimestamp(),
  };
  delete payload.id;

  try {
    if (templateId) {
      await fb.updateDoc(fb.doc(fb.db, TEMPLATES_COLLECTION, templateId), payload);
      return {
        ...normalized,
        id: templateId,
        uploadedAssetsCount: hydrated.uploadedCount,
      };
    }

    payload.createdByUid = uid;
    payload.createdByName = actorName;
    payload.createdAt = fb.serverTimestamp();
    const ref = await fb.addDoc(fb.collection(fb.db, TEMPLATES_COLLECTION), payload);
    return {
      ...normalized,
      id: ref.id,
      createdByUid: uid,
      createdByName: actorName,
      uploadedAssetsCount: hydrated.uploadedCount,
    };
  } catch (err) {
    const code = String(err?.code || '');
    if (code.includes('permission-denied')) {
      throw new Error(
        'تعذّر حفظ القالب سحابياً بسبب صلاحيات Firestore على مجموعة templates.'
      );
    }
    throw err;
  }
}

export async function deleteCustomTemplate(templateId) {
  const id = String(templateId || '').trim();
  if (!id) throw new Error('معرّف القالب غير محدد.');
  await fb.deleteDoc(fb.doc(fb.db, TEMPLATES_COLLECTION, id));
  return { ok: true, id };
}

/**
 * الحذف الذكي للقالب:
 * - المالك أو الإدارة العليا يحذف القالب نهائياً من السحابة.
 * - أي عضو آخر يُخفي القالب من جهازه وقائمته فقط دون المساس به عند الآخرين.
 */
export async function removeTemplateSmart(template) {
  if (!template || !template.id) {
    throw new Error('لم يتم تحديد قالب صالح للإزالة.');
  }

  if (canDeleteTemplatePermanently(template)) {
    try {
      await deleteCustomTemplate(template.id);
      return { ok: true, mode: 'deleted', id: template.id };
    } catch (err) {
      const code = String(err?.code || '');
      if (code.includes('permission-denied')) {
        hideTemplateForCurrentUser(template.id);
        return { ok: true, mode: 'hidden', id: template.id };
      }
      throw err;
    }
  }

  hideTemplateForCurrentUser(template.id);
  return { ok: true, mode: 'hidden', id: template.id };
}

// =============================================================================
// 6. خدمة «مشاريعي السحابية» (Firestore designerProjects + رفع تلقائي للصور إلى R2)
// =============================================================================

function normalizeCloudProjectRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  const updatedAt = normalizeToDate(data.updatedAt) || createdAt;
  return {
    id: String(id || data.id || ''),
    name: String(data.name || 'مشروع بدون اسم').trim(),
    templateId: String(data.templateId || 'tpl-breaking-crimson'),
    photoUrl: String(data.photoUrl || '').trim(),
    thumbnailUrl: String(data.thumbnailUrl || '').trim(),
    editorState: data.editorState && typeof data.editorState === 'object' ? data.editorState : null,
    isSharedWithTeam: Boolean(data.isSharedWithTeam),
    ownerUid: String(data.ownerUid || ''),
    ownerName: String(data.ownerName || ORG_INFO.defaultAuthorName),
    linkedPostId: String(data.linkedPostId || ''),
    updatedAt,
    savedAt: updatedAt ? updatedAt.getTime() : Number(data.savedAt) || Date.now(),
    source: data.source === 'local' ? 'local' : 'cloud',
  };
}

function readLocalBackupProjects() {
  try {
    const raw = window.localStorage.getItem(LOCAL_PROJECTS_BACKUP_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((p) => normalizeCloudProjectRecord(p.id, { ...p, source: 'local' }))
      : [];
  } catch {
    return [];
  }
}

function mirrorProjectLocally(projectObj) {
  try {
    const existing = readLocalBackupProjects().filter((p) => p.id !== projectObj.id);
    existing.unshift({ ...projectObj, source: 'cloud' });
    window.localStorage.setItem(LOCAL_PROJECTS_BACKUP_KEY, JSON.stringify(existing.slice(0, 12)));
  } catch {
    // تجاهل قيود التخزين المحلي
  }
}

export async function listCloudDesignerProjects({ maxItems = 40 } = {}) {
  const state = getState();
  const myUid = state.auth?.user?.uid || '';
  const privileged = isAdmin(state) || isDeveloper(state);

  try {
    const colRef = fb.collection(fb.db, DESIGNER_PROJECTS_COLLECTION);
    let snap;
    try {
      snap = await fb.getDocs(fb.query(colRef, fb.orderBy('updatedAt', 'desc'), fb.limit(maxItems)));
    } catch {
      snap = await fb.getDocs(fb.query(colRef, fb.limit(maxItems)));
    }

    const cloudList = snap.docs
      .map((d) => normalizeCloudProjectRecord(d.id, d.data()))
      .filter((p) => privileged || p.ownerUid === myUid || p.isSharedWithTeam);

    cloudList.sort((a, b) => b.savedAt - a.savedAt);
    return { ok: true, items: cloudList, fromCloud: true };
  } catch (err) {
    const code = String(err?.code || '');
    return {
      ok: false,
      items: readLocalBackupProjects(),
      fromCloud: false,
      error: code.includes('permission-denied')
        ? 'يلزم تحديث قواعد أمان Firestore لمجموعة designerProjects.'
        : err?.message || 'تعذّر جلب المشاريع السحابية حالياً.',
    };
  }
}

export async function saveCloudDesignerProject({
  projectId = '',
  name = '',
  templateId = '',
  editorState = {},
  photoSrc = '',
  canvas = null,
  isSharedWithTeam = false,
  linkedPostId = '',
} = {}) {
  const state = getState();
  const uid = state.auth?.user?.uid || '';
  const actorName =
    state.auth?.staff?.displayName || state.auth?.user?.displayName || ORG_INFO.defaultAuthorName;

  if (!uid) throw new Error('يجب تسجيل الدخول لحفظ المشروع سحابياً.');

  const cleanName = String(name || '').trim().slice(0, 72) || 'مشروع تصميم';
  const hydrated = await hydrateDesignerAssetsToCloud(editorState, photoSrc);
  const thumbnailUrl = canvas ? await uploadDesignerThumbnail(canvas) : '';

  const payload = {
    name: cleanName,
    templateId: String(templateId || 'tpl-breaking-crimson'),
    photoUrl: hydrated.photoUrl,
    thumbnailUrl,
    editorState: hydrated.editorState,
    isSharedWithTeam: Boolean(isSharedWithTeam),
    linkedPostId: String(linkedPostId || ''),
    ownerUid: uid,
    ownerName: actorName,
    updatedAt: fb.serverTimestamp(),
  };

  try {
    let savedId = String(projectId || '').trim();
    if (savedId) {
      await fb.updateDoc(fb.doc(fb.db, DESIGNER_PROJECTS_COLLECTION, savedId), payload);
    } else {
      payload.createdAt = fb.serverTimestamp();
      const ref = await fb.addDoc(fb.collection(fb.db, DESIGNER_PROJECTS_COLLECTION), payload);
      savedId = ref.id;
    }

    const resultRecord = normalizeCloudProjectRecord(savedId, {
      ...payload,
      savedAt: Date.now(),
      source: 'cloud',
    });
    mirrorProjectLocally(resultRecord);

    return {
      ok: true,
      id: savedId,
      project: resultRecord,
      photoUrl: hydrated.photoUrl,
      editorState: hydrated.editorState,
      uploadedAssetsCount: hydrated.uploadedCount,
    };
  } catch (err) {
    const code = String(err?.code || '');
    if (code.includes('permission-denied')) {
      throw new Error(
        'رفض Firestore حفظ المشروع بسبب قواعد الأمان (Rules). حدّث قواعد مجموعة designerProjects ثم أعد المحاولة.'
      );
    }
    throw err;
  }
}

export async function deleteCloudDesignerProject(projectId) {
  const id = String(projectId || '').trim();
  if (!id) throw new Error('معرّف المشروع غير محدد.');

  await fb.deleteDoc(fb.doc(fb.db, DESIGNER_PROJECTS_COLLECTION, id));

  try {
    const remaining = readLocalBackupProjects().filter((p) => p.id !== id);
    window.localStorage.setItem(LOCAL_PROJECTS_BACKUP_KEY, JSON.stringify(remaining));
  } catch {
    // تجاهل
  }

  return { ok: true, id };
}

// === [نهاية القسم 1 من 2 — الصق القسم 2 تحت هذا السطر مباشرة] ===
// =============================================================================
// 7. مُنشئات الطبقات الحرة بحدود موسّعة وخصائص PixelLab Pro
// =============================================================================

export function createExtraTitleLayer(overrides = {}) {
  const defaultFont = getPreferredStudioFont();
  return {
    id: String(
      overrides.id || `ttl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    ),
    text: String(overrides.text || 'نص جديد'),
    xPercent: Number.isFinite(Number(overrides.xPercent)) ? Number(overrides.xPercent) : 50,
    yPercent: Number.isFinite(Number(overrides.yPercent)) ? Number(overrides.yPercent) : 44,
    fontSize: Math.max(12, Math.min(220, Number(overrides.fontSize) || 44)),
    fontFamily: String(overrides.fontFamily || defaultFont || 'Alexandria'),
    fontWeight: String(overrides.fontWeight || '800'),
    italic: Boolean(overrides.italic),
    underline: Boolean(overrides.underline),
    color: String(overrides.color || '#ffffff'),
    align: ['right', 'center', 'left'].includes(overrides.align) ? overrides.align : 'center',
    bgColor: String(overrides.bgColor || 'none'),
    bgRadius: Math.max(0, Math.min(64, Number(overrides.bgRadius ?? 16))),
    bgPadding: Math.max(4, Math.min(54, Number(overrides.bgPadding ?? 16))),
    strokeWidth: Math.max(0, Math.min(16, Number(overrides.strokeWidth ?? 0))),
    strokeColor: String(overrides.strokeColor || '#0f080e'),
    shadowBlur: Math.max(0, Math.min(48, Number(overrides.shadowBlur ?? 12))),
    shadowOffsetX: Math.max(-30, Math.min(30, Number(overrides.shadowOffsetX ?? 0))),
    shadowOffsetY: Math.max(-30, Math.min(30, Number(overrides.shadowOffsetY ?? 4))),
    shadowColor: String(overrides.shadowColor || 'rgba(0,0,0,0.48)'),
    opacity: Math.max(5, Math.min(100, Number(overrides.opacity ?? 100))),
    lineHeight: Math.max(0.9, Math.min(2.2, Number(overrides.lineHeight ?? 1.35))),
    letterSpacing: Math.max(-4, Math.min(24, Number(overrides.letterSpacing ?? 0))),
    curve: Math.max(-100, Math.min(100, Number(overrides.curve ?? 0))),
    maxWidthPercent: Math.max(20, Math.min(96, Number(overrides.maxWidthPercent ?? 84))),
    rotation: Math.max(-180, Math.min(180, Number(overrides.rotation ?? 0))),
    visible: overrides.visible !== false,
    locked: Boolean(overrides.locked),
  };
}

export function createExtraImageLayer(overrides = {}) {
  return {
    id: String(
      overrides.id || `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    ),
    label: String(overrides.label || 'صورة مفرغة'),
    src: String(overrides.src || ''),
    xPercent: Number.isFinite(Number(overrides.xPercent)) ? Number(overrides.xPercent) : 50,
    yPercent: Number.isFinite(Number(overrides.yPercent)) ? Number(overrides.yPercent) : 35,
    size: Math.max(32, Math.min(1400, Number(overrides.size) || 280)),
    rotation: Math.max(-180, Math.min(180, Number(overrides.rotation ?? 0))),
    opacity: Math.max(5, Math.min(100, Number(overrides.opacity ?? 100))),
    flipX: Boolean(overrides.flipX),
    flipY: Boolean(overrides.flipY),
    shape: ['none', 'rounded', 'circle'].includes(overrides.shape) ? overrides.shape : 'none',
    shadowBlur: Math.max(0, Math.min(48, Number(overrides.shadowBlur ?? 0))),
    borderWidth: Math.max(0, Math.min(24, Number(overrides.borderWidth ?? 0))),
    borderColor: String(overrides.borderColor || '#ffffff'),
    visible: overrides.visible !== false,
    locked: Boolean(overrides.locked),
  };
}

const VALID_SHAPE_KINDS = new Set(['rect', 'circle', 'pill', 'line', 'triangle', 'star', 'arrow']);

export function createExtraShapeLayer(overrides = {}) {
  return {
    id: String(
      overrides.id || `shp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    ),
    label: String(overrides.label || 'شكل هندسي'),
    kind: VALID_SHAPE_KINDS.has(overrides.kind) ? overrides.kind : 'rect',
    xPercent: Number.isFinite(Number(overrides.xPercent)) ? Number(overrides.xPercent) : 50,
    yPercent: Number.isFinite(Number(overrides.yPercent)) ? Number(overrides.yPercent) : 50,
    widthPercent: Math.max(2, Math.min(120, Number(overrides.widthPercent ?? 42))),
    heightPercent: Math.max(1, Math.min(120, Number(overrides.heightPercent ?? 14))),
    fillColor: String(overrides.fillColor || '#d91b3e'),
    strokeColor: String(overrides.strokeColor || '#ffffff'),
    strokeWidth: Math.max(0, Math.min(24, Number(overrides.strokeWidth ?? 0))),
    radius: Math.max(0, Math.min(160, Number(overrides.radius ?? 22))),
    opacity: Math.max(5, Math.min(100, Number(overrides.opacity ?? 92))),
    rotation: Math.max(-180, Math.min(180, Number(overrides.rotation ?? 0))),
    visible: overrides.visible !== false,
    locked: Boolean(overrides.locked),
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

export function buildDefaultEditorStateForTemplate(template, { title = '', source = '' } = {}) {
  const tpl = template || BUILTIN_TEMPLATES[0];
  const branding = getState().settings?.branding || {};
  const hasExplicitPublicLogo = Boolean(branding.publicLogoUrl || branding.siteLogoUrl);
  const headlineAlign = tpl.headline?.align || 'right';
  const defaultTextX = Number.isFinite(Number(tpl.headline?.x))
    ? Math.round(Number(tpl.headline.x) * 100)
    : headlineAlign === 'center'
    ? 50
    : headlineAlign === 'left'
    ? 8
    : 92;

  return {
    canvasWidth: Number(tpl.width) || 1080,
    canvasHeight: Number(tpl.height) || 1080,
    bgTransparent: false,
    bgColorStart: tpl.theme?.background || '#16080f',
    bgColorEnd: tpl.theme?.backgroundEnd || tpl.theme?.background || '#470618',
    bgAngle: 135,

    showHeadline: true,
    headlineLocked: false,
    headlineText: String(title || '').trim(),
    headlineWeight: '800',
    headlineItalic: false,
    headlineUnderline: false,
    headlineCurve: 0,
    headlineRotation: 0,
    headlineOpacity: 100,
    headlineShadowBlur: 14,
    headlineShadowOffsetX: 0,
    headlineShadowOffsetY: 4,
    headlineShadowColor: 'rgba(0,0,0,0.48)',
    headlineStroke: 0,
    headlineStrokeColor: '#0f080e',
    headlineBgColor: 'none',
    headlineLineHeight: Number(tpl.headline?.lineHeight) || 1.38,
    headlineLetterSpacing: 0,

    badgeText: tpl.badge?.defaultText ?? tpl.category ?? 'عاجل',
    badgeStyle: tpl.badge?.style === 'breaking' ? 'breaking' : 'auto',
    badgeScale: 100,
    badgeRotation: 0,
    badgeOpacity: 100,
    badgeLocked: false,
    badgeXPercent: Math.round((Number(tpl.badge?.x) || 0.92) * 100),
    badgeYPercent: Math.round((Number(tpl.badge?.y) || 0.065) * 100),

    subtitleText: String(
      source ||
        (tpl.subtitle?.defaultText !== undefined
          ? tpl.subtitle.defaultText
          : ORG_INFO.defaultAuthorName)
    ).trim(),
    subtitleColor: tpl.theme?.subtitleColor || tpl.theme?.textColor || '#ffe4e6',

    fontFamily: tpl.headline?.fontFamily || getPreferredStudioFont() || 'Alexandria',
    fontSize: Number(tpl.headline?.fontSize) || 56,
    textXPercent: defaultTextX,
    textYPercent: Math.round((Number(tpl.headline?.y) || 0.62) * 100),
    textAlign: headlineAlign,
    textColor: tpl.theme?.textColor || '#ffffff',
    accentColor: tpl.theme?.accent || '#d91b3e',
    showAccentBar: tpl.headline?.accentBar !== false,

    photoFrame: tpl.photo?.mode || 'full',
    photoScale: 100,
    photoOffsetX: 0,
    photoOffsetY: 0,
    photoRotation: 0,
    photoFlipX: false,
    photoFlipY: false,
    photoLocked: false,
    photoFilterPreset: 'original',
    photoBrightness: 100,
    photoContrast: 100,
    photoSaturation: 100,
    photoGrayscale: 0,
    photoSepia: 0,
    photoBlur: 0,
    photoVignette: 0,
    overlayOpacity: Math.round((Number(tpl.photo?.overlayOpacity) || 0) * 100),
    overlayStyle: tpl.photo?.overlayStyle || 'bottom-gradient',
    overlayColor: '#0f080e',

    showBadge: Boolean(String(tpl.badge?.defaultText ?? 'عاجل').trim()),
    showBrandBar: tpl.brandBar?.visible !== false,
    brandBarStyle: tpl.brandBar?.style || 'strip',
    brandBarText: '',

    showLogo: Boolean(tpl.logo?.visible || hasExplicitPublicLogo),
    logoLocked: false,
    logoSrc: String(tpl.logo?.src || '').trim() || resolveDefaultPublicLogoUrl(),
    logoXPercent: Math.round((Number(tpl.logo?.x) || 0.12) * 100),
    logoYPercent: Math.round((Number(tpl.logo?.y) || 0.1) * 100),
    logoSize: Number(tpl.logo?.size) || 120,
    logoOpacity: Number(tpl.logo?.opacity) || 100,
    logoRotation: 0,
    logoShadowBlur: 0,
    logoShape: tpl.logo?.shape || 'none',

    extraShapes: Array.isArray(tpl.presetExtraShapes)
      ? tpl.presetExtraShapes.map((s) => createExtraShapeLayer(s))
      : [],
    extraImages: Array.isArray(tpl.presetExtraImages)
      ? tpl.presetExtraImages.map((im) => createExtraImageLayer(im))
      : [],
    extraTitles: Array.isArray(tpl.presetExtraTitles)
      ? tpl.presetExtraTitles.map((t) => createExtraTitleLayer(t))
      : [],
  };
}

// =============================================================================
// 8. أدوات الرسم المساعدة وتحميل الصور الآمن ضد CORS
// =============================================================================

function decodeImgElement(url, { useCors = false } = {}) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    if (useCors) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function storeDecodedImage(key, img) {
  if (!key || !img) return;
  if (decodedImageCache.size >= MAX_IMAGE_CACHE_SIZE) {
    const oldestKey = decodedImageCache.keys().next().value;
    if (oldestKey) decodedImageCache.delete(oldestKey);
  }
  decodedImageCache.set(key, img);
}

/**
 * تحميل وتخزين الصورة مؤقتاً مع حماية CORS لضمان نجاح التصدير والتحميل المباشر.
 */
export async function loadImageCached(src) {
  const clean = String(src || '').trim();
  if (!clean) return null;
  if (decodedImageCache.has(clean)) {
    return decodedImageCache.get(clean);
  }

  const isRemote = /^https?:\/\//i.test(clean);
  let img = await decodeImgElement(clean, { useCors: isRemote });

  // محاولة احتياطية عبر fetch(blob) للصور السحابية إذا تعثّر CORS بسبب الكاش
  if (!img && isRemote) {
    try {
      const res = await fetch(clean, { mode: 'cors', cache: 'no-cache' });
      if (res.ok) {
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        img = await decodeImgElement(objUrl, { useCors: false });
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(objUrl);
          } catch {
            // تجاهل
          }
        }, 4000);
      }
    } catch {
      // تجاهل واللجوء للتحميل القياسي أدناه عند الحاجة
    }
  }

  if (!img && isRemote) {
    img = await decodeImgElement(clean, { useCors: false });
  }

  if (img) storeDecodedImage(clean, img);
  return img;
}

function parseHexToRgb(hex, fallback = [15, 8, 14]) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function hexToRgba(hex, alpha = 1) {
  const [r, g, b] = parseHexToRgb(hex);
  const a = Math.max(0, Math.min(1, Number(alpha) || 0));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`;
}

function shiftHexColor(hex, factor = 0.72) {
  const [r0, g0, b0] = parseHexToRgb(hex, [136, 13, 37]);
  const r = Math.max(0, Math.min(255, Math.round(r0 * factor)));
  const g = Math.max(0, Math.min(255, Math.round(g0 * factor)));
  const b = Math.max(0, Math.min(255, Math.round(b0 * factor)));
  return `rgb(${r}, ${g}, ${b})`;
}

function buildCanvasFilterString(editorState = {}) {
  const parts = [];
  const brightness = Number(editorState.photoBrightness ?? 100);
  const contrast = Number(editorState.photoContrast ?? 100);
  const saturate = Number(editorState.photoSaturation ?? 100);
  const grayscale = Number(editorState.photoGrayscale ?? 0);
  const sepia = Number(editorState.photoSepia ?? 0);
  const blur = Number(editorState.photoBlur ?? 0);

  if (brightness !== 100) parts.push(`brightness(${Math.max(25, Math.min(220, brightness))}%)`);
  if (contrast !== 100) parts.push(`contrast(${Math.max(30, Math.min(220, contrast))}%)`);
  if (saturate !== 100) parts.push(`saturate(${Math.max(0, Math.min(250, saturate))}%)`);
  if (grayscale > 0) parts.push(`grayscale(${Math.max(0, Math.min(100, grayscale))}%)`);
  if (sepia > 0) parts.push(`sepia(${Math.max(0, Math.min(100, sepia))}%)`);
  if (blur > 0) parts.push(`blur(${Math.max(0, Math.min(22, blur))}px)`);

  return parts.length > 0 ? parts.join(' ') : 'none';
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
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

function drawPhotoCover(
  ctx,
  img,
  boxX,
  boxY,
  boxW,
  boxH,
  { scale = 1, offsetX = 0, offsetY = 0, rotation = 0, flipX = false, flipY = false } = {}
) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const baseRatio = Math.max(boxW / iw, boxH / ih);
  const drawW = iw * baseRatio * Math.max(0.25, scale);
  const drawH = ih * baseRatio * Math.max(0.25, scale);

  const centerX = boxX + boxW / 2 + (offsetX / 100) * boxW * 0.5;
  const centerY = boxY + boxH / 2 + (offsetY / 100) * boxH * 0.5;

  ctx.save();
  ctx.translate(centerX, centerY);
  if (rotation) ctx.rotate((Number(rotation) * Math.PI) / 180);
  if (flipX || flipY) ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

function getContainedDimensions(img, maxW, maxH) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const ratio = Math.min(maxW / iw, maxH / ih);
  return {
    w: Math.max(1, iw * ratio),
    h: Math.max(1, ih * ratio),
  };
}

function wrapArabicLines(ctx, text, maxWidth, maxLines = 8) {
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

    if (lines.length < maxLines && current) lines.push(current);
    if (lines.length >= maxLines) break;
  }

  return lines.slice(0, maxLines);
}

export function resolveFontStack(fontId) {
  const fontsList = getAvailableTemplateFonts();
  const found = fontsList.find((f) => f.id === fontId) || fontsList[0];
  return found ? found.family : 'Alexandria, Almarai, sans-serif';
}

function resolveCleanPublicBrandName(overrideText = '') {
  const customOverride = String(overrideText || '').trim();
  if (customOverride) return customOverride;
  const branding = getState().settings?.branding || {};
  const customPublic = String(branding.publicBrandName || branding.templateBrandName || '').trim();
  return customPublic || ORG_INFO.defaultAuthorName;
}

function resolveOptionalBrandTagline() {
  const branding = getState().settings?.branding || {};
  return String(branding.templateBrandTagline || '').trim();
}

function pushHitBox(hitBoxes, W, H, key, x, y, w, h, rotation = 0) {
  hitBoxes.push({
    key,
    xPx: x,
    yPx: y,
    wPx: w,
    hPx: h,
    xPct: (x / W) * 100,
    yPct: (y / H) * 100,
    wPct: (w / W) * 100,
    hPct: (h / H) * 100,
    cxPct: ((x + w / 2) / W) * 100,
    cyPct: ((y + h / 2) / H) * 100,
    rotation: Number(rotation) || 0,
  });
}

/**
 * رسم النص العربي المقوّس (Curve/Arch) عبر تقطيع لوحة مؤقتة لشرائح ناعمة حتى لا تنفصل الحروف العربية.
 */
function drawCurvedArabicBlock(
  ctx,
  {
    lines,
    font,
    fontSize,
    lineH,
    color,
    strokeW,
    strokeColor,
    shadowBlur,
    shadowOffsetX,
    shadowOffsetY,
    shadowColor,
    underline,
    letterSpacing,
    centerX,
    centerY,
    curve,
    maxW,
  }
) {
  const pad = Math.max(36, Math.round(fontSize * 0.65 + strokeW * 2 + shadowBlur));
  const offW = Math.min(2600, Math.max(160, Math.ceil(maxW + pad * 2)));
  const contentH = Math.max(lineH, lines.length * lineH);
  const offH = Math.min(1800, Math.ceil(contentH + pad * 2));

  const off = document.createElement('canvas');
  off.width = offW;
  off.height = offH;
  const octx = off.getContext('2d');
  if (!octx) return;

  octx.direction = 'rtl';
  octx.font = font;
  octx.textAlign = 'center';
  octx.textBaseline = 'top';
  if ('letterSpacing' in octx && letterSpacing) {
    octx.letterSpacing = `${letterSpacing}px`;
  }

  if (shadowBlur > 0) {
    octx.shadowColor = shadowColor || 'rgba(0,0,0,0.48)';
    octx.shadowBlur = shadowBlur;
    octx.shadowOffsetX = shadowOffsetX || 0;
    octx.shadowOffsetY = shadowOffsetY || 3;
  }

  if (strokeW > 0) {
    octx.lineWidth = strokeW * 1.6;
    octx.strokeStyle = strokeColor || '#0f080e';
    octx.lineJoin = 'round';
  }

  octx.fillStyle = color;
  for (let i = 0; i < lines.length; i += 1) {
    const ly = pad + i * lineH;
    if (strokeW > 0) octx.strokeText(lines[i], offW / 2, ly);
    octx.fillText(lines[i], offW / 2, ly);

    if (underline) {
      const mw = octx.measureText(lines[i]).width;
      const uy = ly + Math.round(fontSize * 1.08);
      octx.fillRect(offW / 2 - mw / 2, uy, mw, Math.max(3, Math.round(fontSize * 0.08)));
    }
  }

  const strength = Math.max(0.05, Math.min(1, Math.abs(curve) / 100));
  const totalAngle = strength * Math.PI * 1.12;
  const radius = Math.max(offH * 0.85, offW / totalAngle);
  const sign = curve > 0 ? 1 : -1;
  const step = 3;

  ctx.save();
  ctx.translate(centerX, centerY + sign * radius);
  for (let sx = 0; sx < offW; sx += step) {
    const sw = Math.min(step + 0.8, offW - sx);
    const dx = sx + step / 2 - offW / 2;
    const angle = (dx / radius) * sign;

    ctx.save();
    ctx.rotate(angle);
    ctx.drawImage(
      off,
      sx,
      0,
      sw,
      offH,
      -step / 2,
      sign > 0 ? -radius - offH / 2 : radius - offH / 2,
      sw,
      offH
    );
    ctx.restore();
  }
  ctx.restore();

  off.width = 0;
  off.height = 0;
}

// =============================================================================
// 9. رسم الشارة، الأشكال الاحترافية، الصور المفرغة، الشعار، والعناوين
// =============================================================================

function drawLuxuryBadge(
  ctx,
  hitBoxes,
  {
    W,
    H,
    tpl,
    badgeText,
    badgeStyleMode,
    badgeScale,
    badgeRotation,
    badgeOpacity,
    badgeXPercent,
    badgeYPercent,
    accent,
    badgeTextColor,
    fontFamilyStack,
    align,
  }
) {
  const isBreakingStyle =
    badgeStyleMode === 'breaking'
      ? true
      : badgeStyleMode === 'editorial'
      ? false
      : tpl.badge?.style === 'breaking' ||
        tpl.category === 'عاجل' ||
        /(عاجل|طارئ|هام|مباشر|الآن|فوري)/.test(badgeText);

  const userScale = Math.max(0.45, Math.min(2.2, (Number(badgeScale) || 100) / 100));
  const scaleFactor = (Math.min(W, H) / 1080) * userScale;

  ctx.save();
  ctx.direction = 'rtl';
  ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(badgeOpacity ?? 100) / 100));

  const badgeFontSize = Math.round((isBreakingStyle ? 44 : 34) * scaleFactor);
  ctx.font = `800 ${badgeFontSize}px ${fontFamilyStack}`;
  const textWidth = ctx.measureText(badgeText).width;

  const dotSpace = Math.round((isBreakingStyle ? 44 : 26) * scaleFactor);
  const padStart = Math.round((isBreakingStyle ? 34 : 28) * scaleFactor);
  const padEnd = Math.round((isBreakingStyle ? 36 : 30) * scaleFactor);
  const minW = Math.round((isBreakingStyle ? 228 : 176) * scaleFactor);
  const pillW = Math.min(W * 0.92, Math.max(minW, textWidth + dotSpace + padStart + padEnd));
  const pillH = Math.round((isBreakingStyle ? 82 : 66) * scaleFactor);
  const radius = Math.round((isBreakingStyle ? 22 : 18) * scaleFactor);

  const normY = Number.isFinite(Number(badgeYPercent))
    ? Math.max(1, Math.min(94, Number(badgeYPercent))) / 100
    : Number(tpl.badge?.y) || 0.065;
  const badgeY = Math.round(H * normY);

  let pillX;
  if (Number.isFinite(Number(badgeXPercent))) {
    const xRatio = Math.max(2, Math.min(98, Number(badgeXPercent))) / 100;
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

  pillX = Math.max(12, Math.min(W - pillW - 12, pillX));
  const rot = Number(badgeRotation) || 0;

  if (rot !== 0) {
    ctx.translate(pillX + pillW / 2, badgeY + pillH / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.translate(-(pillX + pillW / 2), -(badgeY + pillH / 2));
  }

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
  const maxInnerTextW = Math.max(70, textAreaRight - textAreaLeft);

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

  pushHitBox(hitBoxes, W, H, 'badge', pillX, badgeY, pillW, pillH, rot);
}

function traceExtraShapePath(ctx, kind, x, y, sw, sh, cx, cy, radius) {
  if (kind === 'circle') {
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(4, sw / 2), Math.max(4, sh / 2), 0, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }

  if (kind === 'pill') {
    drawRoundedRectPath(ctx, x, y, sw, sh, Math.min(sw, sh) / 2);
    return;
  }

  if (kind === 'line') {
    const lineH = Math.max(4, Math.round(sh * 0.4));
    drawRoundedRectPath(ctx, x, cy - lineH / 2, sw, lineH, lineH / 2);
    return;
  }

  if (kind === 'triangle') {
    ctx.beginPath();
    ctx.moveTo(cx, y);
    ctx.lineTo(x + sw, y + sh);
    ctx.lineTo(x, y + sh);
    ctx.closePath();
    return;
  }

  if (kind === 'star') {
    const spikes = 5;
    const outerR = Math.min(sw, sh) / 2;
    const innerR = outerR * 0.44;
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i += 1) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i * Math.PI) / spikes - Math.PI / 2;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    return;
  }

  if (kind === 'arrow') {
    const headW = Math.min(sw * 0.42, sh * 0.9);
    const bodyH = sh * 0.44;
    const bodyTop = cy - bodyH / 2;
    const bodyBot = cy + bodyH / 2;
    ctx.beginPath();
    ctx.moveTo(x, cy);
    ctx.lineTo(x + headW, y);
    ctx.lineTo(x + headW, bodyTop);
    ctx.lineTo(x + sw, bodyTop);
    ctx.lineTo(x + sw, bodyBot);
    ctx.lineTo(x + headW, bodyBot);
    ctx.lineTo(x + headW, y + sh);
    ctx.closePath();
    return;
  }

  drawRoundedRectPath(ctx, x, y, sw, sh, radius);
}

function drawExtraShapeLayers(ctx, hitBoxes, { W, H, extraShapes = [] }) {
  if (!Array.isArray(extraShapes) || extraShapes.length === 0) return;
  const scaleFactor = Math.min(W, H) / 1080;

  for (const shp of extraShapes) {
    if (!shp || shp.visible === false) continue;

    const sw = Math.round((Math.max(2, Math.min(120, Number(shp.widthPercent) || 40)) / 100) * W);
    const sh = Math.round((Math.max(1, Math.min(120, Number(shp.heightPercent) || 14)) / 100) * H);
    const cx = Math.round((Math.max(0, Math.min(100, Number(shp.xPercent ?? 50))) / 100) * W);
    const cy = Math.round((Math.max(0, Math.min(100, Number(shp.yPercent ?? 50))) / 100) * H);
    const x = Math.round(cx - sw / 2);
    const y = Math.round(cy - sh / 2);
    const rot = Number(shp.rotation) || 0;
    const opacity = Math.max(0.05, Math.min(1, Number(shp.opacity ?? 92) / 100));
    const kind = shp.kind || 'rect';
    const strokeW = Math.max(0, Number(shp.strokeWidth) || 0) * scaleFactor;
    const radius = Math.round((Number(shp.radius) || 0) * scaleFactor);

    ctx.save();
    ctx.globalAlpha = opacity;
    if (rot !== 0) {
      ctx.translate(cx, cy);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }

    traceExtraShapePath(ctx, kind, x, y, sw, sh, cx, cy, radius);

    if (shp.fillColor && shp.fillColor !== 'transparent' && shp.fillColor !== 'none') {
      ctx.fillStyle = shp.fillColor;
      ctx.fill();
    }
    if (strokeW > 0) {
      ctx.lineWidth = strokeW;
      ctx.strokeStyle = shp.strokeColor || '#ffffff';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    ctx.restore();
    pushHitBox(hitBoxes, W, H, `shape:${shp.id}`, x, y, sw, Math.max(sh, 26), rot);
  }
}

async function drawExtraImageLayers(ctx, hitBoxes, { W, H, extraImages = [] }) {
  if (!Array.isArray(extraImages) || extraImages.length === 0) return;
  const scaleFactor = Math.min(W, H) / 1080;

  for (const item of extraImages) {
    if (!item || item.visible === false || !item.src) continue;
    const img = await loadImageCached(item.src);
    if (!img) continue;

    const maxSide = Math.round(
      Math.max(32, Math.min(1400, Number(item.size) || 280)) * scaleFactor
    );
    const shape = item.shape || 'none';
    const dims =
      shape === 'none'
        ? getContainedDimensions(img, maxSide, maxSide)
        : { w: maxSide, h: maxSide };

    const cx = Math.round((Math.max(0, Math.min(100, Number(item.xPercent ?? 50))) / 100) * W);
    const cy = Math.round((Math.max(0, Math.min(100, Number(item.yPercent ?? 35))) / 100) * H);
    const x = Math.round(cx - dims.w / 2);
    const y = Math.round(cy - dims.h / 2);
    const rot = Number(item.rotation) || 0;
    const opacity = Math.max(0.05, Math.min(1, Number(item.opacity ?? 100) / 100));
    const shadowBlur = Math.max(0, Number(item.shadowBlur) || 0) * scaleFactor;
    const borderW = Math.max(0, Number(item.borderWidth) || 0) * scaleFactor;

    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.translate(cx, cy);
    if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
    if (item.flipX || item.flipY) ctx.scale(item.flipX ? -1 : 1, item.flipY ? -1 : 1);

    if (shape === 'circle' || shape === 'rounded') {
      const rad = shape === 'circle' ? dims.w / 2 : Math.round(dims.w * 0.16);
      ctx.save();
      drawRoundedRectPath(ctx, -dims.w / 2, -dims.h / 2, dims.w, dims.h, rad);
      ctx.clip();
      drawPhotoCover(ctx, img, -dims.w / 2, -dims.h / 2, dims.w, dims.h, { scale: 1 });
      ctx.restore();

      if (borderW > 0) {
        drawRoundedRectPath(ctx, -dims.w / 2, -dims.h / 2, dims.w, dims.h, rad);
        ctx.lineWidth = borderW;
        ctx.strokeStyle = item.borderColor || '#ffffff';
        ctx.stroke();
      }
    } else {
      if (shadowBlur > 0) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.38)';
        ctx.shadowBlur = shadowBlur;
        ctx.shadowOffsetY = Math.round(shadowBlur * 0.25);
      }
      ctx.drawImage(img, -dims.w / 2, -dims.h / 2, dims.w, dims.h);
    }

    ctx.restore();
    pushHitBox(hitBoxes, W, H, `img:${item.id}`, x, y, dims.w, dims.h, rot);
  }
}

async function drawSiteLogoLayer(ctx, hitBoxes, { W, H, editorState }) {
  if (!editorState.showLogo) return;
  const logoUrl = String(editorState.logoSrc || resolveDefaultPublicLogoUrl()).trim();
  if (!logoUrl) return;

  const logoImg = await loadImageCached(logoUrl);
  if (!logoImg) return;

  const scaleFactor = Math.min(W, H) / 1080;
  const maxSide = Math.round(
    Math.max(36, Math.min(900, Number(editorState.logoSize) || 120)) * scaleFactor
  );
  const xRatio = Math.max(0, Math.min(100, Number(editorState.logoXPercent ?? 12))) / 100;
  const yRatio = Math.max(0, Math.min(100, Number(editorState.logoYPercent ?? 10))) / 100;
  const opacity = Math.max(0.05, Math.min(1, Number(editorState.logoOpacity ?? 100) / 100));
  const shape = editorState.logoShape || 'none';
  const rot = Number(editorState.logoRotation) || 0;
  const shadowBlur = Math.max(0, Number(editorState.logoShadowBlur) || 0) * scaleFactor;

  const cx = Math.round(W * xRatio);
  const cy = Math.round(H * yRatio);
  const dims =
    shape === 'none'
      ? getContainedDimensions(logoImg, maxSide, maxSide)
      : { w: maxSide, h: maxSide };

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(cx, cy);
  if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);

  if (shape === 'circle' || shape === 'rounded') {
    const pad = Math.round(maxSide * 0.11);
    const outerSize = maxSide + pad * 2;
    const rad = shape === 'circle' ? outerSize / 2 : Math.round(outerSize * 0.24);

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.26)';
    ctx.shadowBlur = 16 * scaleFactor;
    ctx.shadowOffsetY = 5 * scaleFactor;
    drawRoundedRectPath(ctx, -outerSize / 2, -outerSize / 2, outerSize, outerSize, rad);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.stroke();
    ctx.restore();

    ctx.save();
    drawRoundedRectPath(ctx, -outerSize / 2, -outerSize / 2, outerSize, outerSize, rad);
    ctx.clip();
    const inner = getContainedDimensions(logoImg, maxSide, maxSide);
    ctx.drawImage(logoImg, -inner.w / 2, -inner.h / 2, inner.w, inner.h);
    ctx.restore();

    ctx.restore();
    pushHitBox(
      hitBoxes,
      W,
      H,
      'logo',
      cx - outerSize / 2,
      cy - outerSize / 2,
      outerSize,
      outerSize,
      rot
    );
    return;
  }

  if (shadowBlur > 0) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetY = Math.round(shadowBlur * 0.22);
  }
  ctx.drawImage(logoImg, -dims.w / 2, -dims.h / 2, dims.w, dims.h);
  ctx.restore();

  pushHitBox(hitBoxes, W, H, 'logo', cx - dims.w / 2, cy - dims.h / 2, dims.w, dims.h, rot);
}

function drawExtraTitleLayers(ctx, hitBoxes, { W, H, extraTitles = [] }) {
  if (!Array.isArray(extraTitles) || extraTitles.length === 0) return;
  const scaleFactor = Math.min(W, H) / 1080;

  for (const rawItem of extraTitles) {
    if (!rawItem || rawItem.visible === false) continue;
    const text = String(rawItem.text || '').trim();
    if (!text) continue;

    const fontSize = Math.round(
      Math.max(12, Math.min(220, Number(rawItem.fontSize) || 44)) * scaleFactor
    );
    const lineH = Math.round(
      fontSize * Math.max(0.9, Math.min(2.2, Number(rawItem.lineHeight) || 1.35))
    );
    const fontStack = resolveFontStack(rawItem.fontFamily || 'Alexandria');
    const weight = String(rawItem.fontWeight || '800');
    const italicPrefix = rawItem.italic ? 'italic ' : '';
    const fontStr = `${italicPrefix}${weight} ${fontSize}px ${fontStack}`;
    const align = ['right', 'center', 'left'].includes(rawItem.align) ? rawItem.align : 'center';
    const xRatio = Math.max(1, Math.min(99, Number(rawItem.xPercent ?? 50))) / 100;
    const yRatio = Math.max(1, Math.min(98, Number(rawItem.yPercent ?? 44))) / 100;
    const maxW = Math.round(
      W * (Math.max(20, Math.min(96, Number(rawItem.maxWidthPercent) || 84)) / 100)
    );
    const anchorX = Math.round(W * xRatio);
    const anchorY = Math.round(H * yRatio);
    const color = String(rawItem.color || '#ffffff');
    const bgColor = String(rawItem.bgColor || 'none');
    const rotation = Math.max(-180, Math.min(180, Number(rawItem.rotation) || 0));
    const opacity = Math.max(0.05, Math.min(1, Number(rawItem.opacity ?? 100) / 100));
    const strokeW = Math.max(0, Math.min(16, Number(rawItem.strokeWidth) || 0)) * scaleFactor;
    const shadowBlur = Math.max(0, Math.min(48, Number(rawItem.shadowBlur ?? 12))) * scaleFactor;
    const shadowOffsetX = Math.round((Number(rawItem.shadowOffsetX) || 0) * scaleFactor);
    const shadowOffsetY = Math.round((Number(rawItem.shadowOffsetY ?? 4)) * scaleFactor);
    const letterSpacing = Number(rawItem.letterSpacing) || 0;
    const curve = Math.max(-100, Math.min(100, Number(rawItem.curve) || 0));

    ctx.save();
    ctx.direction = 'rtl';
    ctx.globalAlpha = opacity;
    ctx.font = fontStr;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    if ('letterSpacing' in ctx && letterSpacing) {
      ctx.letterSpacing = `${letterSpacing}px`;
    }

    const lines = wrapArabicLines(ctx, text, maxW, 8);
    if (lines.length === 0) {
      ctx.restore();
      continue;
    }

    let maxMeasured = 0;
    for (const ln of lines) {
      maxMeasured = Math.max(maxMeasured, ctx.measureText(ln).width);
    }

    const totalH = lines.length * lineH;
    const padX = Math.round((Number(rawItem.bgPadding ?? 16) + 4) * scaleFactor);
    const padY = Math.round(Number(rawItem.bgPadding ?? 16) * 0.65 * scaleFactor);
    const boxW = Math.min(W - 16, Math.max(80, maxMeasured + padX * 2));
    const boxH = Math.max(fontSize + padY, totalH + padY * 2 - Math.round(fontSize * 0.16));

    let boxX;
    if (align === 'center') boxX = Math.round(anchorX - boxW / 2);
    else if (align === 'left') boxX = Math.round(anchorX - padX);
    else boxX = Math.round(anchorX - boxW + padX);
    const boxY = Math.round(anchorY - padY);

    const centerX = boxX + boxW / 2;
    const centerY = boxY + boxH / 2;

    if (rotation !== 0) {
      ctx.translate(centerX, centerY);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.translate(-centerX, -centerY);
    }

    if (curve !== 0) {
      drawCurvedArabicBlock(ctx, {
        lines,
        font: fontStr,
        fontSize,
        lineH,
        color,
        strokeW,
        strokeColor: rawItem.strokeColor || '#0f080e',
        shadowBlur,
        shadowOffsetX,
        shadowOffsetY,
        shadowColor: rawItem.shadowColor || 'rgba(0,0,0,0.48)',
        underline: Boolean(rawItem.underline),
        letterSpacing,
        centerX,
        centerY,
        curve,
        maxW: Math.min(maxW, maxMeasured + 24),
      });
      ctx.restore();
      pushHitBox(hitBoxes, W, H, `extra:${rawItem.id}`, boxX, boxY, boxW, boxH, rotation);
      continue;
    }

    if (bgColor && bgColor !== 'none' && bgColor !== 'transparent') {
      const bgRad = Math.round(Number(rawItem.bgRadius ?? 16) * scaleFactor);
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
      ctx.shadowBlur = 12 * scaleFactor;
      ctx.shadowOffsetY = 4 * scaleFactor;
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, bgRad);
      ctx.fillStyle = bgColor;
      ctx.fill();
      ctx.restore();
    }

    if (shadowBlur > 0) {
      ctx.shadowColor = rawItem.shadowColor || 'rgba(0, 0, 0, 0.48)';
      ctx.shadowBlur = shadowBlur;
      ctx.shadowOffsetX = shadowOffsetX;
      ctx.shadowOffsetY = shadowOffsetY;
    }

    if (strokeW > 0) {
      ctx.lineWidth = strokeW * 1.6;
      ctx.strokeStyle = rawItem.strokeColor || '#0f080e';
      ctx.lineJoin = 'round';
    }

    ctx.fillStyle = color;
    for (let i = 0; i < lines.length; i += 1) {
      const ly = anchorY + i * lineH;
      if (strokeW > 0) ctx.strokeText(lines[i], anchorX, ly, maxW);
      ctx.fillText(lines[i], anchorX, ly, maxW);

      if (rawItem.underline) {
        const mw = Math.min(maxW, ctx.measureText(lines[i]).width);
        let ux = anchorX - mw;
        if (align === 'center') ux = anchorX - mw / 2;
        else if (align === 'left') ux = anchorX;
        ctx.fillRect(
          ux,
          ly + Math.round(fontSize * 1.08),
          mw,
          Math.max(3, Math.round(fontSize * 0.08))
        );
      }
    }

    ctx.restore();
    pushHitBox(hitBoxes, W, H, `extra:${rawItem.id}`, boxX, boxY, boxW, boxH, rotation);
  }
}

function drawSelectionOverlay(ctx, box, W, H) {
  if (!box) return;
  const scaleFactor = Math.min(W, H) / 1080;
  const pad = Math.round(10 * scaleFactor);
  const x = box.xPx - pad;
  const y = box.yPx - pad;
  const w = box.wPx + pad * 2;
  const h = box.hPx + pad * 2;
  const cx = x + w / 2;
  const cy = y + h / 2;

  ctx.save();
  if (box.rotation) {
    ctx.translate(cx, cy);
    ctx.rotate((box.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  ctx.lineWidth = Math.max(2.5, 3 * scaleFactor);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.strokeRect(x, y, w, h);

  ctx.setLineDash([Math.round(12 * scaleFactor), Math.round(8 * scaleFactor)]);
  ctx.strokeStyle = '#e11d48';
  ctx.strokeRect(x, y, w, h);
  ctx.setLineDash([]);

  const r = Math.max(7, Math.round(10 * scaleFactor));
  const corners = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ];
  for (const [px, py] of corners) {
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = Math.max(2, 3 * scaleFactor);
    ctx.strokeStyle = '#e11d48';
    ctx.stroke();
  }

  ctx.restore();
}

// =============================================================================
// 10. المحرك الرئيسي للرسم الحي على Canvas (للتوافق مع designer.js)
// =============================================================================

export async function renderTemplateToCanvas(
  canvas,
  template,
  editorState = {},
  photoSrc = '',
  options = {}
) {
  if (!(canvas instanceof HTMLCanvasElement)) return { hitBoxes: [] };

  const tpl = template || BUILTIN_TEMPLATES[0];
  const W = Math.max(320, Math.min(3000, Number(editorState.canvasWidth || tpl.width) || 1080));
  const H = Math.max(320, Math.min(3000, Number(editorState.canvasHeight || tpl.height) || 1080));

  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return { hitBoxes: [] };

  const hitBoxes = [];
  const scaleFactor = Math.min(W, H) / 1080;
  const theme = tpl.theme || {};
  const accent = editorState.accentColor || theme.accent || '#d91b3e';
  const textColor = editorState.textColor || theme.textColor || '#ffffff';
  const subtitleColor = editorState.subtitleColor || theme.subtitleColor || textColor;
  const frameMode = editorState.photoFrame || tpl.photo?.mode || 'full';
  const overlayAlpha = Math.max(
    0,
    Math.min(1, Number(editorState.overlayOpacity ?? (tpl.photo?.overlayOpacity ?? 0.72) * 100) / 100)
  );
  const overlayStyle = editorState.overlayStyle || tpl.photo?.overlayStyle || 'bottom-gradient';
  const overlayColor = editorState.overlayColor || '#0f080e';

  ctx.clearRect(0, 0, W, H);

  if (!editorState.bgTransparent) {
    const bgAngleRad = ((Number(editorState.bgAngle ?? 135)) * Math.PI) / 180;
    const gx = Math.cos(bgAngleRad) * (W / 2);
    const gy = Math.sin(bgAngleRad) * (H / 2);
    const bgGrad = ctx.createLinearGradient(W / 2 - gx, H / 2 - gy, W / 2 + gx, H / 2 + gy);
    bgGrad.addColorStop(0, editorState.bgColorStart || theme.background || '#16080f');
    bgGrad.addColorStop(1, editorState.bgColorEnd || theme.backgroundEnd || theme.background || '#470618');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    const orbGrad = ctx.createRadialGradient(W * 0.16, H * 0.14, 10, W * 0.16, H * 0.14, W * 0.52);
    orbGrad.addColorStop(0, hexToRgba(accent, 0.16));
    orbGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = orbGrad;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  const effectivePhotoSrc =
    String(photoSrc || '').trim() || String(tpl.photo?.defaultImageUrl || '').trim();
  const photoImg =
    effectivePhotoSrc && frameMode !== 'none' ? await loadImageCached(effectivePhotoSrc) : null;
  const scale = (Number(editorState.photoScale) || 100) / 100;
  const offX = Number(editorState.photoOffsetX) || 0;
  const offY = Number(editorState.photoOffsetY) || 0;
  const photoRotation = Number(editorState.photoRotation) || 0;
  const photoFlipX = Boolean(editorState.photoFlipX);
  const photoFlipY = Boolean(editorState.photoFlipY);
  const vignetteStrength = Math.max(0, Math.min(90, Number(editorState.photoVignette) || 0)) / 100;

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

  if (frameMode !== 'none' && (photoImg || !editorState.bgTransparent)) {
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
      ctx.save();
      const filterStr = buildCanvasFilterString(editorState);
      if ('filter' in ctx && filterStr !== 'none') {
        ctx.filter = filterStr;
      }
      drawPhotoCover(ctx, photoImg, photoBox.x, photoBox.y, photoBox.w, photoBox.h, {
        scale,
        offsetX: offX,
        offsetY: offY,
        rotation: photoRotation,
        flipX: photoFlipX,
        flipY: photoFlipY,
      });
      ctx.restore();
    } else if (frameMode === 'circle' || frameMode === 'top-card') {
      const phGrad = ctx.createLinearGradient(
        photoBox.x,
        photoBox.y,
        photoBox.x + photoBox.w,
        photoBox.y + photoBox.h
      );
      phGrad.addColorStop(0, hexToRgba(accent, 0.22));
      phGrad.addColorStop(1, hexToRgba(accent, 0.08));
      ctx.fillStyle = phGrad;
      ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
    }

    if (vignetteStrength > 0 && photoImg) {
      const vx = photoBox.x + photoBox.w / 2;
      const vy = photoBox.y + photoBox.h / 2;
      const vr0 = Math.min(photoBox.w, photoBox.h) * 0.22;
      const vr1 = Math.max(photoBox.w, photoBox.h) * 0.72;
      const vigGrad = ctx.createRadialGradient(vx, vy, vr0, vx, vy, vr1);
      vigGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vigGrad.addColorStop(1, `rgba(10, 5, 10, ${vignetteStrength.toFixed(2)})`);
      ctx.fillStyle = vigGrad;
      ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
    }

    if (overlayAlpha > 0 && frameMode !== 'circle' && overlayStyle !== 'none') {
      if (overlayStyle === 'full-tint') {
        ctx.fillStyle = hexToRgba(overlayColor, overlayAlpha);
        ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
      } else if (overlayStyle === 'top-bottom') {
        const tbGrad = ctx.createLinearGradient(0, photoBox.y, 0, photoBox.y + photoBox.h);
        tbGrad.addColorStop(0, hexToRgba(overlayColor, Math.min(0.92, overlayAlpha * 0.82)));
        tbGrad.addColorStop(0.32, hexToRgba(overlayColor, 0.06));
        tbGrad.addColorStop(0.62, hexToRgba(overlayColor, 0.16));
        tbGrad.addColorStop(1, hexToRgba(overlayColor, Math.min(0.96, overlayAlpha + 0.14)));
        ctx.fillStyle = tbGrad;
        ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);
      } else {
        const ovGrad = ctx.createLinearGradient(
          0,
          photoBox.y + photoBox.h * 0.22,
          0,
          photoBox.y + photoBox.h
        );
        ovGrad.addColorStop(0, hexToRgba(overlayColor, 0.04));
        ovGrad.addColorStop(0.55, hexToRgba(overlayColor, overlayAlpha * 0.58));
        ovGrad.addColorStop(1, hexToRgba(overlayColor, Math.min(0.95, overlayAlpha + 0.14)));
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

  drawExtraShapeLayers(ctx, hitBoxes, {
    W,
    H,
    extraShapes: editorState.extraShapes,
  });

  await drawExtraImageLayers(ctx, hitBoxes, {
    W,
    H,
    extraImages: editorState.extraImages,
  });

  const activeFontId = editorState.fontFamily || tpl.headline?.fontFamily;
  const fontFamilyStack = resolveFontStack(activeFontId);
  const showBadge = editorState.showBadge !== false;
  const badgeText = String(editorState.badgeText || '').trim();
  const textAlign = editorState.textAlign || tpl.headline?.align || 'right';

  if (showBadge && badgeText) {
    drawLuxuryBadge(ctx, hitBoxes, {
      W,
      H,
      tpl,
      badgeText,
      badgeStyleMode: editorState.badgeStyle || 'auto',
      badgeScale: editorState.badgeScale || 100,
      badgeRotation: editorState.badgeRotation || 0,
      badgeOpacity: editorState.badgeOpacity ?? 100,
      badgeXPercent: editorState.badgeXPercent,
      badgeYPercent: editorState.badgeYPercent,
      accent,
      badgeTextColor: theme.badgeText || '#ffffff',
      fontFamilyStack,
      align: editorState.textAlign || tpl.badge?.align || 'right',
    });
  }

  const showHeadline = editorState.showHeadline !== false;
  if (showHeadline) {
    const headlineText =
      String(editorState.headlineText || '').trim() ||
      (tpl.id === 'tpl-blank-canvas'
        ? 'اضغط مرتين لتعديل النص'
        : 'اكتب عنوان الخبر ليظهر هنا مباشرة');
    const fontSize = Math.round(
      Math.max(12, Math.min(220, Number(editorState.fontSize) || 56)) * scaleFactor
    );
    const lineHeightRatio = Math.max(
      0.9,
      Math.min(2.2, Number(editorState.headlineLineHeight) || Number(tpl.headline?.lineHeight) || 1.38)
    );
    const lineHeightPx = Math.round(fontSize * lineHeightRatio);
    const maxTextW = Math.round(W * (Number(tpl.headline?.maxWidth) || 0.86));
    const startY = Math.round(
      (Math.max(1, Math.min(95, Number(editorState.textYPercent ?? 62))) / 100) * H
    );

    let anchorX;
    if (Number.isFinite(Number(editorState.textXPercent))) {
      anchorX = Math.round(
        (Math.max(2, Math.min(98, Number(editorState.textXPercent))) / 100) * W
      );
    } else if (textAlign === 'center') {
      anchorX = W / 2;
    } else if (textAlign === 'left') {
      anchorX = W * 0.08;
    } else {
      anchorX = W * 0.92;
    }

    const headRot = Number(editorState.headlineRotation) || 0;
    const headOpacity = Math.max(0.05, Math.min(1, Number(editorState.headlineOpacity ?? 100) / 100));
    const headWeight = String(editorState.headlineWeight || '800');
    const headItalic = editorState.headlineItalic ? 'italic ' : '';
    const headFontStr = `${headItalic}${headWeight} ${fontSize}px ${fontFamilyStack}`;
    const headLetterSpacing = Number(editorState.headlineLetterSpacing) || 0;
    const headCurve = Math.max(-100, Math.min(100, Number(editorState.headlineCurve) || 0));
    const headShadowBlur = Math.max(0, Number(editorState.headlineShadowBlur ?? 14)) * scaleFactor;
    const headShadowOffX = Math.round((Number(editorState.headlineShadowOffsetX) || 0) * scaleFactor);
    const headShadowOffY = Math.round((Number(editorState.headlineShadowOffsetY ?? 4)) * scaleFactor);
    const strokeWidth = Math.max(0, Math.min(16, Number(editorState.headlineStroke) || 0)) * scaleFactor;

    ctx.save();
    ctx.direction = 'rtl';
    ctx.globalAlpha = headOpacity;
    ctx.font = headFontStr;
    ctx.textBaseline = 'top';
    ctx.textAlign = textAlign;
    if ('letterSpacing' in ctx && headLetterSpacing) {
      ctx.letterSpacing = `${headLetterSpacing}px`;
    }

    const lines = wrapArabicLines(ctx, headlineText, maxTextW, tpl.headline?.maxLines || 6);

    let maxMeasured = 0;
    for (const ln of lines) {
      maxMeasured = Math.max(maxMeasured, ctx.measureText(ln).width);
    }
    const padX = Math.round(20 * scaleFactor);
    const padY = Math.round(12 * scaleFactor);
    const boxW = Math.min(W - 20, Math.max(100, maxMeasured + padX * 2));
    const boxH = Math.max(lineHeightPx, lines.length * lineHeightPx + padY);
    let boxX;
    if (textAlign === 'center') boxX = Math.round(anchorX - boxW / 2);
    else if (textAlign === 'left') boxX = Math.round(anchorX - padX);
    else boxX = Math.round(anchorX - boxW + padX);
    const boxY = Math.round(startY - padY * 0.6);

    if (headRot !== 0) {
      ctx.translate(boxX + boxW / 2, boxY + boxH / 2);
      ctx.rotate((headRot * Math.PI) / 180);
      ctx.translate(-(boxX + boxW / 2), -(boxY + boxH / 2));
    }

    if (headCurve !== 0) {
      drawCurvedArabicBlock(ctx, {
        lines,
        font: headFontStr,
        fontSize,
        lineH: lineHeightPx,
        color: textColor,
        strokeW: strokeWidth,
        strokeColor: editorState.headlineStrokeColor || 'rgba(15, 8, 14, 0.88)',
        shadowBlur: headShadowBlur,
        shadowOffsetX: headShadowOffX,
        shadowOffsetY: headShadowOffY,
        shadowColor: editorState.headlineShadowColor || 'rgba(0, 0, 0, 0.48)',
        underline: Boolean(editorState.headlineUnderline),
        letterSpacing: headLetterSpacing,
        centerX: boxX + boxW / 2,
        centerY: boxY + boxH / 2,
        curve: headCurve,
        maxW: Math.min(maxTextW, maxMeasured + 28),
      });
    } else {
      const headlineBgColor = String(editorState.headlineBgColor || 'none');
      if (
        headlineBgColor &&
        headlineBgColor !== 'none' &&
        headlineBgColor !== 'transparent' &&
        lines.length > 0
      ) {
        ctx.save();
        drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH + padY * 0.4, Math.round(18 * scaleFactor));
        ctx.fillStyle = headlineBgColor;
        ctx.fill();
        ctx.restore();
      }

      const showAccentBar =
        editorState.showAccentBar !== undefined
          ? Boolean(editorState.showAccentBar)
          : Boolean(tpl.headline?.accentBar);

      if (showAccentBar && textAlign === 'right' && lines.length > 0) {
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

      if (headShadowBlur > 0) {
        ctx.shadowColor = editorState.headlineShadowColor || 'rgba(0, 0, 0, 0.48)';
        ctx.shadowBlur = headShadowBlur;
        ctx.shadowOffsetX = headShadowOffX;
        ctx.shadowOffsetY = headShadowOffY;
      }

      if (strokeWidth > 0) {
        ctx.lineWidth = strokeWidth * 1.5;
        ctx.strokeStyle = editorState.headlineStrokeColor || 'rgba(15, 8, 14, 0.88)';
        ctx.lineJoin = 'round';
      }

      ctx.fillStyle = textColor;
      for (let i = 0; i < lines.length; i += 1) {
        const ly = startY + i * lineHeightPx;
        if (strokeWidth > 0) ctx.strokeText(lines[i], anchorX, ly);
        ctx.fillText(lines[i], anchorX, ly);

        if (editorState.headlineUnderline) {
          const mw = Math.min(maxTextW, ctx.measureText(lines[i]).width);
          let ux = anchorX - mw;
          if (textAlign === 'center') ux = anchorX - mw / 2;
          else if (textAlign === 'left') ux = anchorX;
          ctx.fillRect(
            ux,
            ly + Math.round(fontSize * 1.08),
            mw,
            Math.max(3, Math.round(fontSize * 0.08))
          );
        }
      }
    }

    const subtitleText = String(editorState.subtitleText || '').trim();
    if (subtitleText) {
      const subY =
        startY +
        Math.max(1, lines.length) * lineHeightPx +
        Math.round((Number(tpl.subtitle?.yOffset) || 22) * scaleFactor);
      if (subY < H - Math.round(78 * scaleFactor)) {
        const subSize = Math.round((Number(tpl.subtitle?.fontSize) || 26) * scaleFactor);
        ctx.font = `700 ${subSize}px ${fontFamilyStack}`;
        ctx.shadowBlur = 4;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = subtitleColor;
        ctx.fillText(subtitleText, anchorX, subY, maxTextW);
      }
    }

    ctx.restore();
    pushHitBox(hitBoxes, W, H, 'headline', boxX, boxY, boxW, boxH, headRot);
  }

  drawExtraTitleLayers(ctx, hitBoxes, {
    W,
    H,
    extraTitles: editorState.extraTitles,
  });

  await drawSiteLogoLayer(ctx, hitBoxes, { W, H, editorState });

  if (editorState.showBrandBar !== false) {
    const brandName = resolveCleanPublicBrandName(editorState.brandBarText);
    const optionalTagline = resolveOptionalBrandTagline();
    const brandStyle = editorState.brandBarStyle || tpl.brandBar?.style || 'strip';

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

  if (options?.selectedLayerKey && options.selectedLayerKey !== 'photo') {
    const targetBox = hitBoxes.find((b) => b.key === options.selectedLayerKey);
    if (targetBox) {
      drawSelectionOverlay(ctx, targetBox, W, H);
    }
  }

  return { hitBoxes };
}

// =============================================================================
// 11. أدوات التصدير: تحميل محلي مباشر PNG/WebP بلا روابط خارجية + مشاركة فورية
// =============================================================================

export function canvasToExportBlob(canvas, { mimeType = 'image/png', quality = 0.96 } = {}) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('تعذّر تصدير الصورة من اللوحة الحالية.'));
        },
        mimeType,
        quality
      );
    } catch (err) {
      reject(err);
    }
  });
}

export async function downloadCanvasImage(
  canvas,
  baseName = 'hujariyapress-design',
  { mimeType = 'image/png', quality = 0.96 } = {}
) {
  const blob = await canvasToExportBlob(canvas, { mimeType, quality });
  const safeName = String(baseName || 'hujariyapress-design')
    .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);

  const ext = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/jpeg' ? 'jpg' : 'png';
  const fileName = `${safeName || 'hujariyapress'}-${Date.now().toString(36)}.${ext}`;

  if (typeof mediaService.downloadBlobDirectly === 'function') {
    return mediaService.downloadBlobDirectly(blob, fileName);
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 15000);
  return { ok: true, fileName, size: blob.size };
}

export async function shareCanvasImage(
  canvas,
  { title = 'حجرية برس', text = '', baseName = 'hujariyapress-card' } = {}
) {
  const blob = await canvasToExportBlob(canvas, { mimeType: 'image/png', quality: 0.96 });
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
