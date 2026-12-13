// =============================================================================
// محرك التصميم الحر للدفتر (روح Canva داخل جسد PixelLab) — استوديو حجرية برس
// المسار: js/views/notebook/studio-engine.js
// خلفية متعددة الطبقات + إطار زجاجي ضبابي حقيقي + أقنعة هندسية + موارد SVG عصرية
// + نظام الشعار المتكيّف مع كافة المقاسات + فحص الروابط الخارجية وتكييف أبعاد اللوحة
// تقويس النص العربي المتصل + خطوط محاذاة مغناطيسية + سجل تراجع وإعادة (Undo/Redo)
// صفر إيموجي — محسّن للعمل السلس على الهواتف ووكلاء المهام
// =============================================================================

import {
  CANVAS_SIZE_PRESETS,
  ensureStudioFontReady,
  getPreferredStudioFont,
  loadImageCached,
  resolveFontStack,
} from '../../services/templates-service.js';

export const STUDIO_SIZE_PRESETS = CANVAS_SIZE_PRESETS;

// =============================================================================
// 1. لوحات التدرجات، الأقنعة الهندسية، الإطار الزجاجي، ومواضع الشعار المتكيّف
// =============================================================================

export const MODERN_GRADIENT_PRESETS = Object.freeze([
  { id: 'crimson-night', label: 'قرمزي ليلي', start: '#180912', end: '#7f0d2b', angle: 145, orb: '#f43f5e' },
  { id: 'crimson-day', label: 'وردي نهاري', start: '#ffffff', end: '#ffe4e6', angle: 160, orb: '#fb7185' },
  { id: 'obsidian-rose', label: 'أوبسيديان قرمزي', start: '#0f1016', end: '#3b0a1e', angle: 135, orb: '#e11d48' },
  { id: 'deep-slate', label: 'فولاذي صحفي', start: '#0f172a', end: '#1e293b', angle: 140, orb: '#38bdf8' },
  { id: 'emerald-field', label: 'زمردي ميداني', start: '#062624', end: '#0f766e', angle: 135, orb: '#2dd4bf' },
  { id: 'warm-amber', label: 'ذهبي عاجل', start: '#2b1205', end: '#b45309', angle: 140, orb: '#f59e0b' },
  { id: 'royal-indigo', label: 'نيلي عصري', start: '#0f122b', end: '#3730a3', angle: 145, orb: '#818cf8' },
  { id: 'clean-pearl', label: 'لؤلؤي نقي', start: '#ffffff', end: '#f1f5f9', angle: 180, orb: '#e11d48' },
]);

export const OVERLAY_MASK_SHAPES = Object.freeze([
  { id: 'rect', label: 'منحني', icon: 'square' },
  { id: 'squircle', label: 'ناعم', icon: 'app-window' },
  { id: 'circle', label: 'دائري', icon: 'circle' },
  { id: 'diamond', label: 'معيّن', icon: 'diamond' },
  { id: 'hexagon', label: 'سداسي', icon: 'hexagon' },
  { id: 'arch', label: 'قوس', icon: 'landmark' },
  { id: 'pill', label: 'كبسولة', icon: 'rectangle-horizontal' },
]);

export const GLASS_FRAME_TINTS = Object.freeze([
  { id: 'frost', label: 'زجاج أبيض', fill: 'rgba(255, 255, 255, 0.24)', border: 'rgba(255, 255, 255, 0.62)', glow: 'rgba(255, 255, 255, 0.28)' },
  { id: 'smoke', label: 'زجاج داكن', fill: 'rgba(20, 14, 24, 0.36)', border: 'rgba(255, 255, 255, 0.36)', glow: 'rgba(15, 10, 18, 0.24)' },
  { id: 'crimson', label: 'زجاج قرمزي', fill: 'rgba(225, 29, 72, 0.26)', border: 'rgba(255, 228, 230, 0.65)', glow: 'rgba(244, 63, 94, 0.32)' },
  { id: 'gold', label: 'زجاج ذهبي', fill: 'rgba(217, 119, 6, 0.22)', border: 'rgba(254, 243, 199, 0.65)', glow: 'rgba(245, 158, 11, 0.25)' },
]);

export const WATERMARK_POSITIONS = Object.freeze([
  { id: 'top-right', label: 'أعلى اليمين' },
  { id: 'top-left', label: 'أعلى اليسار' },
  { id: 'top-center', label: 'أعلى الوسط' },
  { id: 'bottom-right', label: 'أسفل اليمين' },
  { id: 'bottom-left', label: 'أسفل اليسار' },
  { id: 'bottom-center', label: 'أسفل الوسط' },
]);

export const WATERMARK_BACKDROPS = Object.freeze([
  { id: 'none', label: 'شفاف' },
  { id: 'glass-rounded', label: 'زجاجي ناعم' },
  { id: 'glass-circle', label: 'زجاجي دائري' },
  { id: 'solid-light', label: 'بطاقة بيضاء' },
  { id: 'solid-dark', label: 'بطاقة داكنة' },
]);

// =============================================================================
// 2. حزمة الموارد المتجهة العصرية (أيقونات التواصل الاجتماعي + عناصر تحريرية نقية)
// =============================================================================

export const MODERN_VECTOR_PACK = Object.freeze([
  // --- أيقونات التواصل الاجتماعي الحديثة ---
  {
    id: 'social-facebook',
    group: 'social',
    label: 'فيسبوك',
    defaultColor: '#ffffff',
    defaultBg: '#1877f2',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="currentColor" d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.8 1.4-3.8 3.9v2.3H8v3h2.5V21h3z"/>',
  },
  {
    id: 'social-messenger',
    group: 'social',
    label: 'ماسنجر',
    defaultColor: '#ffffff',
    defaultBg: '#0084ff',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3C6.8 3 2.6 6.9 2.6 11.7c0 2.7 1.3 5.1 3.4 6.7V21l3.1-1.7c.9.2 1.9.4 2.9.4 5.2 0 9.4-3.9 9.4-8.7S17.2 3 12 3z"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m8.2 13.8 2.8-3.1 2 1.8 2.8-3"/>',
  },
  {
    id: 'social-instagram',
    group: 'social',
    label: 'إنستغرام',
    defaultColor: '#ffffff',
    defaultBg: '#db2777',
    viewBox: '0 0 24 24',
    svgBody:
      '<rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.5" cy="6.5" r="1.2" fill="currentColor"/>',
  },
  {
    id: 'social-x',
    group: 'social',
    label: 'منصة X',
    defaultColor: '#ffffff',
    defaultBg: '#111827',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>',
  },
  {
    id: 'social-whatsapp',
    group: 'social',
    label: 'واتساب',
    defaultColor: '#ffffff',
    defaultBg: '#16a34a',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M20.5 11.5a8.5 8.5 0 0 1-12.5 7.5L3.5 20.5 5 16a8.5 8.5 0 1 1 15.5-4.5z"/><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M9.6 8.9c.2-.3.5-.3.7 0l.8 1.3c.1.2.1.5-.1.7l-.5.5c.6 1 1.4 1.8 2.4 2.4l.5-.5c.2-.2.5-.2.7-.1l1.3.8c.3.2.3.5 0 .7-.5.5-1.3.7-2 .5-2-.6-3.9-2.5-4.5-4.5-.2-.7 0-1.5.7-1.8z"/>',
  },
  {
    id: 'social-telegram',
    group: 'social',
    label: 'تليجرام',
    defaultColor: '#ffffff',
    defaultBg: '#0284c7',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m21.5 3.5-6.8 18-3.5-7.8-7.8-3.5 18.1-6.7z"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M21.5 3.5 11.2 13.7"/>',
  },
  {
    id: 'social-tiktok',
    group: 'social',
    label: 'تيك توك',
    defaultColor: '#ffffff',
    defaultBg: '#18121a',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M10 12.2a4.2 4.2 0 1 0 3.8 4.2V4a5.2 5.2 0 0 0 5.2 5.1"/>',
  },
  {
    id: 'social-youtube',
    group: 'social',
    label: 'يوتيوب',
    defaultColor: '#ffffff',
    defaultBg: '#dc2626',
    viewBox: '0 0 24 24',
    svgBody:
      '<rect x="2.5" y="5.5" width="19" height="13" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><polygon points="10,9.2 15.8,12 10,14.8" fill="currentColor"/>',
  },
  {
    id: 'social-globe',
    group: 'social',
    label: 'الموقع',
    defaultColor: '#ffffff',
    defaultBg: '#e11d48',
    viewBox: '0 0 24 24',
    svgBody:
      '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><ellipse cx="12" cy="12" rx="4" ry="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path fill="none" stroke="currentColor" stroke-width="1.8" d="M3.5 9h17M3.5 15h17"/>',
  },
  {
    id: 'social-mail',
    group: 'social',
    label: 'بريد',
    defaultColor: '#ffffff',
    defaultBg: '#be123c',
    viewBox: '0 0 24 24',
    svgBody:
      '<rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m4 7 8 6 8-6"/>',
  },

  // --- عناصر تحريرية وتصميمية عصرية نقية ---
  {
    id: 'ed-live-pulse',
    group: 'editorial',
    label: 'بث مباشر',
    defaultColor: '#f43f5e',
    defaultBg: '#18121a',
    viewBox: '0 0 24 24',
    svgBody:
      '<circle cx="12" cy="12" r="9" fill="currentColor" opacity="0.22"/><circle cx="12" cy="12" r="6" fill="currentColor" opacity="0.45"/><circle cx="12" cy="12" r="3.4" fill="currentColor"/>',
  },
  {
    id: 'ed-verified',
    group: 'editorial',
    label: 'توثيق',
    defaultColor: '#ffffff',
    defaultBg: '#e11d48',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M12 2.8 14.7 5l3.5-.2.9 3.4 3 1.9-1.1 3.3 1.1 3.3-3 1.9-.9 3.4-3.5-.2L12 21.2 9.3 19l-3.5.2-.9-3.4-3-1.9 1.1-3.3-1.1-3.3 3-1.9.9-3.4 3.5.2z"/><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m8.8 12.2 2.2 2.2 4.4-4.6"/>',
  },
  {
    id: 'ed-quote',
    group: 'editorial',
    label: 'اقتباس',
    defaultColor: '#f43f5e',
    defaultBg: '#ffffff',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="currentColor" d="M9.6 7H5.5A2.5 2.5 0 0 0 3 9.5v4A2.5 2.5 0 0 0 5.5 16h2.2c-.3 1.4-1.2 2.3-2.9 2.7l.7 2c3.2-.8 5-3.1 5-6.7V7.9A.9.9 0 0 0 9.6 7zm11 0h-4.1A2.5 2.5 0 0 0 14 9.5v4a2.5 2.5 0 0 0 2.5 2.5h2.2c-.3 1.4-1.2 2.3-2.9 2.7l.7 2c3.2-.8 5-3.1 5-6.7V7.9a.9.9 0 0 0-.9-.9z"/>',
  },
  {
    id: 'ed-location',
    group: 'editorial',
    label: 'موقع',
    defaultColor: '#ffffff',
    defaultBg: '#e11d48',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 21s7-5.9 7-11.2A7 7 0 1 0 5 9.8C5 15.1 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.5" fill="none" stroke="currentColor" stroke-width="2"/>',
  },
  {
    id: 'ed-divider',
    group: 'editorial',
    label: 'فاصل عصري',
    defaultColor: '#e11d48',
    defaultBg: 'none',
    viewBox: '0 0 120 24',
    svgBody:
      '<rect x="6" y="10" width="84" height="4" rx="2" fill="currentColor"/><rect x="96" y="10" width="18" height="4" rx="2" fill="currentColor" opacity="0.45"/>',
  },
  {
    id: 'ed-glass-card',
    group: 'editorial',
    label: 'لوح زجاجي',
    defaultColor: '#ffffff',
    defaultBg: 'none',
    viewBox: '0 0 120 60',
    svgBody:
      '<rect x="2" y="2" width="116" height="56" rx="16" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-opacity="0.65" stroke-width="2"/>',
  },
  {
    id: 'ed-pill-tag',
    group: 'editorial',
    label: 'شريط عاجل',
    defaultColor: '#e11d48',
    defaultBg: 'none',
    viewBox: '0 0 120 40',
    svgBody:
      '<rect x="2" y="4" width="116" height="32" rx="16" fill="currentColor"/><circle cx="100" cy="20" r="5" fill="#ffffff"/>',
  },
  {
    id: 'ed-arrow',
    group: 'editorial',
    label: 'سهم',
    defaultColor: '#ffffff',
    defaultBg: '#e11d48',
    viewBox: '0 0 24 24',
    svgBody:
      '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M19 12H5m0 0 6-6m-6 6 6 6"/>',
  },
]);

const vectorImageCache = new Map();

export function getVectorSpecById(vectorId) {
  return MODERN_VECTOR_PACK.find((v) => v.id === vectorId) || MODERN_VECTOR_PACK[0];
}

export function buildVectorPreviewSvg(vectorSpec, color = 'currentColor') {
  const spec = typeof vectorSpec === 'string' ? getVectorSpecById(vectorSpec) : vectorSpec;
  return `<svg viewBox="${spec.viewBox}" style="color:${color};" aria-hidden="true">${spec.svgBody}</svg>`;
}

function loadVectorRasterImage(vectorId, color = '#ffffff') {
  const spec = getVectorSpecById(vectorId);
  const key = `${spec.id}|${color}`;
  if (vectorImageCache.has(key)) {
    return Promise.resolve(vectorImageCache.get(key));
  }

  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${spec.viewBox}" color="${color}">${spec.svgBody}</svg>`;
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (vectorImageCache.size > 80) {
        const firstKey = vectorImageCache.keys().next().value;
        if (firstKey) vectorImageCache.delete(firstKey);
      }
      vectorImageCache.set(key, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

// =============================================================================
// 3. مُنشئات المشهد، الشعار المتكيّف، والطبقات الحرة (بلا أي قالب مفروض)
// =============================================================================

function makeLayerId(prefix = 'lyr') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createDefaultWatermark(overrides = {}) {
  const raw = overrides && typeof overrides === 'object' ? overrides : {};
  const validPos = WATERMARK_POSITIONS.some((p) => p.id === raw.position)
    ? raw.position
    : 'top-left';
  const validBg = WATERMARK_BACKDROPS.some((b) => b.id === raw.backdrop)
    ? raw.backdrop
    : 'none';

  return {
    enabled: Boolean(raw.enabled),
    logoId: String(raw.logoId || '').trim(),
    logoName: String(raw.logoName || '').trim(),
    logoUrl: String(raw.logoUrl || '').trim(),
    position: validPos,
    sizePct: Math.max(6, Math.min(36, Number(raw.sizePct) || 15)),
    marginPct: Math.max(1.5, Math.min(14, Number(raw.marginPct ?? 4.2))),
    opacity: Math.max(15, Math.min(100, Number(raw.opacity ?? 94))),
    backdrop: validBg,
    shadow: raw.shadow !== false,
  };
}

export function createEmptyStudioScene({ width = 1080, height = 1080, watermark = null } = {}) {
  return {
    version: 2,
    width: Math.max(320, Math.min(2400, Number(width) || 1080)),
    height: Math.max(320, Math.min(2400, Number(height) || 1080)),
    background: {
      mode: 'gradient', // 'transparent' | 'solid' | 'gradient'
      colorStart: '#ffffff',
      colorEnd: '#fff1f2',
      angle: 155,
      orbColor: '',
      imageUrl: '',
      imageScale: 100,
      imageOffsetX: 0,
      imageOffsetY: 0,
      imageBlur: 0,
      imageBrightness: 100,
      imageContrast: 100,
      overlayOpacity: 0,
      overlayStyle: 'bottom', // 'none' | 'bottom' | 'full' | 'top-bottom'
      overlayColor: '#120810',
    },
    watermark: createDefaultWatermark(watermark || {}),
    layers: [],
  };
}

export function createTextLayer(overrides = {}) {
  const preferredFont = getPreferredStudioFont();
  return {
    id: String(overrides.id || makeLayerId('txt')),
    type: 'text',
    name: String(overrides.name || 'طبقة نص'),
    text: String(overrides.text !== undefined ? overrides.text : 'اكتب النص هنا'),
    x: Number.isFinite(Number(overrides.x)) ? Number(overrides.x) : 50,
    y: Number.isFinite(Number(overrides.y)) ? Number(overrides.y) : 50,
    fontFamily: String(overrides.fontFamily || preferredFont || 'Alexandria'),
    fontSize: Math.max(14, Math.min(220, Number(overrides.fontSize) || 56)),
    fontWeight: String(overrides.fontWeight || '800'),
    italic: Boolean(overrides.italic),
    underline: Boolean(overrides.underline),
    align: ['right', 'center', 'left'].includes(overrides.align) ? overrides.align : 'center',
    color: String(overrides.color || '#1e161d'),
    maxWidthPct: Math.max(20, Math.min(96, Number(overrides.maxWidthPct) || 84)),
    lineHeight: Math.max(0.95, Math.min(2.2, Number(overrides.lineHeight) || 1.38)),
    letterSpacing: Math.max(-4, Math.min(20, Number(overrides.letterSpacing) || 0)),
    curve: Math.max(-100, Math.min(100, Number(overrides.curve) || 0)),
    rotation: Math.max(-180, Math.min(180, Number(overrides.rotation) || 0)),
    opacity: Math.max(5, Math.min(100, Number(overrides.opacity ?? 100))),
    strokeWidth: Math.max(0, Math.min(16, Number(overrides.strokeWidth) || 0)),
    strokeColor: String(overrides.strokeColor || '#0f080e'),
    shadowBlur: Math.max(0, Math.min(48, Number(overrides.shadowBlur ?? 10))),
    shadowOffsetX: Math.max(-30, Math.min(30, Number(overrides.shadowOffsetX) || 0)),
    shadowOffsetY: Math.max(-30, Math.min(30, Number(overrides.shadowOffsetY ?? 4))),
    shadowColor: String(overrides.shadowColor || 'rgba(0,0,0,0.36)'),
    bgMode: ['none', 'solid', 'glass'].includes(overrides.bgMode) ? overrides.bgMode : 'none',
    bgColor: String(overrides.bgColor || '#e11d48'),
    bgRadius: Math.max(0, Math.min(60, Number(overrides.bgRadius ?? 18))),
    bgPadding: Math.max(6, Math.min(54, Number(overrides.bgPadding ?? 18))),
    glassTint: GLASS_FRAME_TINTS.some((g) => g.id === overrides.glassTint)
      ? overrides.glassTint
      : 'frost',
    visible: overrides.visible !== false,
    locked: Boolean(overrides.locked),
  };
}

export function createImageLayer(overrides = {}) {
  return {
    id: String(overrides.id || makeLayerId('img')),
    type: 'image',
    name: String(overrides.name || 'صورة تراكبية'),
    src: String(overrides.src || ''),
    x: Number.isFinite(Number(overrides.x)) ? Number(overrides.x) : 50,
    y: Number.isFinite(Number(overrides.y)) ? Number(overrides.y) : 50,
    widthPct: Math.max(6, Math.min(140, Number(overrides.widthPct) || 56)),
    aspectRatio: Math.max(0.15, Math.min(6, Number(overrides.aspectRatio) || 1)),
    fitMode: overrides.fitMode === 'contain' ? 'contain' : 'cover',
    rotation: Math.max(-180, Math.min(180, Number(overrides.rotation) || 0)),
    opacity: Math.max(5, Math.min(100, Number(overrides.opacity ?? 100))),
    flipX: Boolean(overrides.flipX),
    flipY: Boolean(overrides.flipY),
    maskShape: OVERLAY_MASK_SHAPES.some((m) => m.id === overrides.maskShape)
      ? overrides.maskShape
      : 'rect',
    borderRadius: Math.max(0, Math.min(50, Number(overrides.borderRadius ?? 8))),
    borderWidth: Math.max(0, Math.min(28, Number(overrides.borderWidth) || 0)),
    borderColor: String(overrides.borderColor || '#ffffff'),
    shadowBlur: Math.max(0, Math.min(60, Number(overrides.shadowBlur ?? 18))),
    glassFrame: {
      enabled: Boolean(overrides.glassFrame?.enabled),
      padding: Math.max(4, Math.min(44, Number(overrides.glassFrame?.padding ?? 16))),
      tint: GLASS_FRAME_TINTS.some((g) => g.id === overrides.glassFrame?.tint)
        ? overrides.glassFrame.tint
        : 'frost',
      opacity: Math.max(15, Math.min(100, Number(overrides.glassFrame?.opacity ?? 82))),
      blur: Math.max(0, Math.min(28, Number(overrides.glassFrame?.blur ?? 14))),
      borderWidth: Math.max(1, Math.min(8, Number(overrides.glassFrame?.borderWidth ?? 2))),
    },
    isTemplateImage: Boolean(overrides.isTemplateImage),
    visible: overrides.visible !== false,
    locked: Boolean(overrides.locked),
  };
}

export function createVectorLayer(vectorId = 'social-facebook', overrides = {}) {
  const spec = getVectorSpecById(vectorId);
  return {
    id: String(overrides.id || makeLayerId('vec')),
    type: 'vector',
    vectorId: spec.id,
    name: String(overrides.name || spec.label),
    x: Number.isFinite(Number(overrides.x)) ? Number(overrides.x) : 50,
    y: Number.isFinite(Number(overrides.y)) ? Number(overrides.y) : 50,
    sizePct: Math.max(4, Math.min(95, Number(overrides.sizePct) || (spec.group === 'social' ? 11 : 22))),
    color: String(overrides.color || spec.defaultColor || '#ffffff'),
    badgeStyle: ['none', 'glass-circle', 'glass-rounded', 'solid-circle', 'solid-rounded'].includes(
      overrides.badgeStyle
    )
      ? overrides.badgeStyle
      : spec.group === 'social'
      ? 'glass-circle'
      : 'none',
    badgeColor: String(overrides.badgeColor || spec.defaultBg || '#e11d48'),
    rotation: Math.max(-180, Math.min(180, Number(overrides.rotation) || 0)),
    opacity: Math.max(5, Math.min(100, Number(overrides.opacity ?? 100))),
    shadowBlur: Math.max(0, Math.min(40, Number(overrides.shadowBlur ?? 8))),
    visible: overrides.visible !== false,
    locked: Boolean(overrides.locked),
  };
}

export function cloneScene(scene) {
  return JSON.parse(JSON.stringify(scene));
}

export function normalizeStudioScene(raw) {
  const base = createEmptyStudioScene({
    width: raw?.width || 1080,
    height: raw?.height || 1080,
    watermark: raw?.watermark || null,
  });

  if (!raw || typeof raw !== 'object') return base;

  const bg = raw.background && typeof raw.background === 'object' ? raw.background : {};
  base.background = {
    ...base.background,
    ...bg,
  };

  base.watermark = createDefaultWatermark(raw.watermark || {});

  if (Array.isArray(raw.layers)) {
    base.layers = raw.layers
      .filter((l) => l && typeof l === 'object')
      .map((l) => {
        if (l.type === 'text') return createTextLayer(l);
        if (l.type === 'vector') return createVectorLayer(l.vectorId, l);
        return createImageLayer(l);
      });
  }

  return base;
}

/**
 * تحميل قالب سحابي داخل الدفتر:
 * - القوالب التشاركية (`studioScene`): تُحمّل بطبقاتها وأقفالها وشعارها المتكيّف كما هي.
 * - أي قالب آخر يعتمد على صورة: يُدرج كصورة خالصة فقط بلا أي نصوص افتراضية.
 */
export function createSceneFromCloudTemplate(tpl) {
  if (!tpl || typeof tpl !== 'object') {
    return createEmptyStudioScene();
  }

  if (tpl.studioScene && Array.isArray(tpl.studioScene.layers)) {
    return normalizeStudioScene(tpl.studioScene);
  }

  const scene = createEmptyStudioScene({
    width: Number(tpl.width) || 1080,
    height: Number(tpl.height) || 1080,
  });

  const pureImgUrl = String(
    tpl.imageUrl || tpl.photo?.defaultImageUrl || tpl.thumbImageUrl || ''
  ).trim();

  if (pureImgUrl) {
    scene.background.mode = 'transparent';
    scene.layers.push(
      createImageLayer({
        name: `قالب: ${tpl.name || 'صورة'}`,
        src: pureImgUrl,
        x: 50,
        y: 50,
        widthPct: 100,
        aspectRatio: scene.width / scene.height,
        fitMode: 'contain',
        borderRadius: 0,
        shadowBlur: 0,
        isTemplateImage: true,
        locked: true,
      })
    );
  } else if (tpl.theme) {
    scene.background.mode = 'gradient';
    scene.background.colorStart = tpl.theme.background || '#180912';
    scene.background.colorEnd = tpl.theme.backgroundEnd || tpl.theme.accent || '#7f0d2b';
    scene.background.orbColor = tpl.theme.accent || '';
  }

  return scene;
}

// =============================================================================
// 4. تكييف مقاس اللوحة، فحص روابط الصور الخارجية (CORS)، وسجل التراجع
// =============================================================================

/**
 * حساب أبعاد لوحة نظيفة متطابقة مع نسبة عرض/ارتفاع الصورة المختارة (بحد أقصى 1600px).
 */
export function computeAdaptiveCanvasDimensions(naturalW, naturalH, maxSide = 1600) {
  const iw = Math.max(1, Number(naturalW) || 1080);
  const ih = Math.max(1, Number(naturalH) || 1080);
  const ratio = iw / ih;

  let w = iw;
  let h = ih;

  if (Math.max(w, h) > maxSide) {
    const scale = maxSide / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }

  // تكبير الصور الصغيرة جداً إلى حد واضح للطباعة والنشر مع حفظ النسبة
  const minTarget = 720;
  if (Math.max(w, h) < minTarget) {
    const up = minTarget / Math.max(w, h);
    w = Math.round(w * up);
    h = Math.round(h * up);
  }

  // تقييد النسب المتطرفة جداً لحماية استقرار الذاكرة على الهاتف
  w = Math.max(320, Math.min(2000, w));
  h = Math.max(320, Math.min(2000, Math.round(w / Math.max(0.35, Math.min(3.2, ratio)))));

  return { width: w, height: h };
}

function testImageCanvasExportable(img) {
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, 2, 2);
    c.toDataURL('image/png');
    c.width = 0;
    c.height = 0;
    return true;
  } catch {
    return false;
  }
}

function loadProbeImageWithTimeout(url, { useCors = false, timeoutMs = 12000 } = {}) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    if (useCors) img.crossOrigin = 'anonymous';

    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };

    const timer = window.setTimeout(() => done(null), timeoutMs);
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
}

/**
 * فحص رابط صورة خارجية: التحقق من صلاحيته واستخراج أبعاده ومعرفة هل يسمح بتصدير Canvas (CORS).
 */
export async function probeExternalImageUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(url)) {
    return {
      ok: false,
      url,
      width: 0,
      height: 0,
      corsOk: false,
      error: 'الرابط غير صالح؛ يجب أن يبدأ بـ https:// أو http://.',
    };
  }

  // المحاولة 1: التحميل بوضع CORS للتحقق من قابلية التصدير وتطبيق الشعار فوقه
  const corsImg = await loadProbeImageWithTimeout(url, { useCors: true, timeoutMs: 11000 });
  if (corsImg) {
    const w = corsImg.naturalWidth || corsImg.width || 1080;
    const h = corsImg.naturalHeight || corsImg.height || 1080;
    const exportable = testImageCanvasExportable(corsImg);
    return {
      ok: true,
      url,
      width: w,
      height: h,
      corsOk: exportable,
      error: '',
    };
  }

  // المحاولة 2: التحميل الاعتيادي (تظهر الصورة لكن المصدر يمنع تصديرها من Canvas)
  const plainImg = await loadProbeImageWithTimeout(url, { useCors: false, timeoutMs: 11000 });
  if (plainImg) {
    return {
      ok: true,
      url,
      width: plainImg.naturalWidth || plainImg.width || 1080,
      height: plainImg.naturalHeight || plainImg.height || 1080,
      corsOk: false,
      error: '',
    };
  }

  return {
    ok: false,
    url,
    width: 0,
    height: 0,
    corsOk: false,
    error: 'تعذّر تحميل الصورة من هذا الرابط؛ تأكد أنه رابط صورة مباشر (وليس صفحة مقال).',
  };
}

export function createSceneHistory(initialScene, maxSteps = 35) {
  const stack = [cloneScene(initialScene)];
  let index = 0;

  return {
    push(scene) {
      const snap = cloneScene(scene);
      if (index < stack.length - 1) {
        stack.splice(index + 1);
      }
      stack.push(snap);
      if (stack.length > maxSteps) {
        stack.shift();
      }
      index = stack.length - 1;
    },
    canUndo() {
      return index > 0;
    },
    canRedo() {
      return index < stack.length - 1;
    },
    undo() {
      if (index <= 0) return null;
      index -= 1;
      return cloneScene(stack[index]);
    },
    redo() {
      if (index >= stack.length - 1) return null;
      index += 1;
      return cloneScene(stack[index]);
    },
    reset(scene) {
      stack.length = 0;
      stack.push(cloneScene(scene));
      index = 0;
    },
  };
}

// === [نهاية القسم 1 من 2 — الصق القسم 2 تحت هذا السطر مباشرة] ===
// =============================================================================
// 5. أدوات الهندسة، الأقنعة، الإطار الزجاجي الحقيقي، والنص العربي المقوّس
// =============================================================================

function traceRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function traceMaskPath(ctx, shape, x, y, w, h, radiusPx = 0) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = w / 2;
  const ry = h / 2;

  if (shape === 'circle') {
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(2, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }

  if (shape === 'pill') {
    traceRoundedRect(ctx, x, y, w, h, Math.min(w, h) / 2);
    return;
  }

  if (shape === 'squircle') {
    const r = Math.min(w, h) * 0.28;
    traceRoundedRect(ctx, x, y, w, h, r);
    return;
  }

  if (shape === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(cx, y);
    ctx.lineTo(x + w, cy);
    ctx.lineTo(cx, y + h);
    ctx.lineTo(x, cy);
    ctx.closePath();
    return;
  }

  if (shape === 'hexagon') {
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (Math.PI / 3) * i - Math.PI / 2;
      const px = cx + Math.cos(a) * rx;
      const py = cy + Math.sin(a) * ry;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    return;
  }

  if (shape === 'arch') {
    const topR = Math.min(rx, h * 0.55);
    const botR = Math.max(0, Math.min(radiusPx * 0.4, rx * 0.3));
    ctx.beginPath();
    ctx.moveTo(x, y + topR);
    ctx.quadraticCurveTo(x, y, cx, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + topR);
    ctx.lineTo(x + w, y + h - botR);
    ctx.quadraticCurveTo(x + w, y + h, x + w - botR, y + h);
    ctx.lineTo(x + botR, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - botR);
    ctx.closePath();
    return;
  }

  traceRoundedRect(ctx, x, y, w, h, radiusPx);
}

/**
 * رسم لوح زجاجي ضبابي حقيقي (Frosted Glass) عبر نسخ خلفية اللوحة وتمويهها داخل المسار.
 */
function drawFrostedGlassPanel(
  ctx,
  sourceCanvas,
  {
    cx,
    cy,
    w,
    h,
    rotation = 0,
    shape = 'rect',
    radiusPx = 22,
    tintId = 'frost',
    opacityPct = 82,
    blurPx = 14,
    borderWidth = 2,
  }
) {
  const tint = GLASS_FRAME_TINTS.find((t) => t.id === tintId) || GLASS_FRAME_TINTS[0];
  const alphaMul = Math.max(0.15, Math.min(1, Number(opacityPct ?? 82) / 100));
  const x = -w / 2;
  const y = -h / 2;

  ctx.save();
  ctx.translate(cx, cy);
  if (rotation) ctx.rotate((rotation * Math.PI) / 180);

  // 1) ظل زجاجي خارجي ناعم
  ctx.save();
  ctx.shadowColor = 'rgba(15, 10, 20, 0.24)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  traceMaskPath(ctx, shape, x, y, w, h, radiusPx);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.fill();
  ctx.restore();

  // 2) تمويه حقيقي لما خلف الإطار الزجاجي (Real Backdrop Blur on Canvas)
  if (sourceCanvas && blurPx > 0 && 'filter' in ctx) {
    try {
      const snap = document.createElement('canvas');
      snap.width = sourceCanvas.width;
      snap.height = sourceCanvas.height;
      const sctx = snap.getContext('2d');
      if (sctx) {
        sctx.drawImage(sourceCanvas, 0, 0);
        ctx.save();
        traceMaskPath(ctx, shape, x, y, w, h, radiusPx);
        ctx.clip();
        ctx.filter = `blur(${Math.round(blurPx)}px)`;
        if (rotation) ctx.rotate((-rotation * Math.PI) / 180);
        ctx.drawImage(snap, -cx, -cy);
        ctx.restore();
      }
      snap.width = 0;
      snap.height = 0;
    } catch {
      // استمرار بالطبقة الشفافة في حال قيود الذاكرة أو CORS
    }
  }

  // 3) طبقة التعتيم الزجاجي + اللمعة القطرية
  ctx.save();
  traceMaskPath(ctx, shape, x, y, w, h, radiusPx);
  ctx.clip();
  ctx.globalAlpha = alphaMul;
  ctx.fillStyle = tint.fill;
  ctx.fillRect(x, y, w, h);

  const sheen = ctx.createLinearGradient(x, y, x + w, y + h);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.36)');
  sheen.addColorStop(0.42, 'rgba(255, 255, 255, 0.08)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  // 4) حد زجاجي مضيء أنيق
  ctx.save();
  traceMaskPath(ctx, shape, x, y, w, h, radiusPx);
  ctx.lineWidth = Math.max(1, borderWidth);
  ctx.strokeStyle = tint.border;
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

function drawImageInsideBox(ctx, img, x, y, w, h, fitMode = 'cover') {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const ratio = fitMode === 'contain' ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih);
  const dw = iw * ratio;
  const dh = ih * ratio;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

function wrapArabicLines(ctx, text, maxWidth, maxLines = 12) {
  const clean = String(text || '');
  if (!clean.trim()) return [];
  const paragraphs = clean.split(/\r?\n/);
  const lines = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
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

function drawCurvedArabicText(
  ctx,
  {
    lines,
    fontStr,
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
  const offW = Math.min(2400, Math.max(180, Math.ceil(maxW + pad * 2)));
  const offH = Math.min(1800, Math.ceil(Math.max(lineH, lines.length * lineH) + pad * 2));

  const off = document.createElement('canvas');
  off.width = offW;
  off.height = offH;
  const octx = off.getContext('2d');
  if (!octx) return;

  octx.direction = 'rtl';
  octx.font = fontStr;
  octx.textAlign = 'center';
  octx.textBaseline = 'top';
  if ('letterSpacing' in octx && letterSpacing) {
    octx.letterSpacing = `${letterSpacing}px`;
  }

  if (shadowBlur > 0) {
    octx.shadowColor = shadowColor;
    octx.shadowBlur = shadowBlur;
    octx.shadowOffsetX = shadowOffsetX;
    octx.shadowOffsetY = shadowOffsetY;
  }

  if (strokeW > 0) {
    octx.lineWidth = strokeW * 1.6;
    octx.strokeStyle = strokeColor;
    octx.lineJoin = 'round';
  }

  octx.fillStyle = color;
  for (let i = 0; i < lines.length; i += 1) {
    const ly = pad + i * lineH;
    if (strokeW > 0) octx.strokeText(lines[i], offW / 2, ly);
    octx.fillText(lines[i], offW / 2, ly);
    if (underline && lines[i]) {
      const mw = octx.measureText(lines[i]).width;
      octx.fillRect(
        offW / 2 - mw / 2,
        ly + Math.round(fontSize * 1.08),
        mw,
        Math.max(3, Math.round(fontSize * 0.08))
      );
    }
  }

  const strength = Math.max(0.05, Math.min(1, Math.abs(curve) / 100));
  const totalAngle = strength * Math.PI * 1.1;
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
// 6. خطوط المحاذاة المغناطيسية (Snap Guides) وكشف اللمس (Hit-Testing)
// =============================================================================

export function computeMagneticSnap(xPct, yPct, threshold = 2.0) {
  let sx = xPct;
  let sy = yPct;
  const guides = { x: null, y: null };

  const snapTargets = [50, 8, 92];
  for (const target of snapTargets) {
    if (Math.abs(xPct - target) <= threshold) {
      sx = target;
      guides.x = target;
      break;
    }
  }

  for (const target of snapTargets) {
    if (Math.abs(yPct - target) <= threshold) {
      sy = target;
      guides.y = target;
      break;
    }
  }

  return { x: sx, y: sy, guides };
}

export function hitTestStudioHitBoxes(hitBoxes = [], canvasX, canvasY) {
  // الفحص من الأعلى إلى الأسفل (آخر طبقة مرسومة لها الأولوية)
  for (let i = hitBoxes.length - 1; i >= 0; i -= 1) {
    const b = hitBoxes[i];
    const cx = b.xPx + b.wPx / 2;
    const cy = b.yPx + b.hPx / 2;
    let lx = canvasX - cx;
    let ly = canvasY - cy;

    if (b.rotation) {
      const rad = (-b.rotation * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rx = lx * cos - ly * sin;
      const ry = lx * sin + ly * cos;
      lx = rx;
      ly = ry;
    }

    const pad = 16;
    if (
      lx >= -b.wPx / 2 - pad &&
      lx <= b.wPx / 2 + pad &&
      ly >= -b.hPx / 2 - pad &&
      ly <= b.hPx / 2 + pad
    ) {
      return b;
    }
  }
  return null;
}

// =============================================================================
// 7. رسم الشعار التلقائي المتكيّف مع كافة المقاسات والنسب (Adaptive Watermark)
// =============================================================================

async function drawAdaptiveWatermarkLayer(ctx, sourceCanvas, { W, H, watermark }) {
  if (!watermark || !watermark.enabled || !watermark.logoUrl) return;

  const logoImg = await loadImageCached(watermark.logoUrl);
  if (!logoImg) return;

  const iw = logoImg.naturalWidth || logoImg.width || 1;
  const ih = logoImg.naturalHeight || logoImg.height || 1;
  const ar = iw / ih;

  const minSide = Math.min(W, H);
  const scaleFactor = minSide / 1080;
  const sizePct = Math.max(6, Math.min(36, Number(watermark.sizePct) || 15));
  const marginPct = Math.max(1.5, Math.min(14, Number(watermark.marginPct ?? 4.2)));
  const opacity = Math.max(0.15, Math.min(1, Number(watermark.opacity ?? 94) / 100));
  const backdrop = String(watermark.backdrop || 'none');
  const pos = String(watermark.position || 'top-left');

  const baseTarget = Math.round((sizePct / 100) * minSide);
  let drawW = baseTarget;
  let drawH = baseTarget;

  // تكييف ذكي يحترم أبعاد الشعار (مربع أو أفقي عريض أو عمودي) دون تشويه
  if (ar > 1.32) {
    const targetH = Math.max(20, Math.round(baseTarget * 0.74));
    drawW = Math.min(Math.round(W * 0.44), Math.round(targetH * ar));
    drawH = Math.max(16, Math.round(drawW / ar));
  } else if (ar < 0.75) {
    const targetW = Math.max(20, Math.round(baseTarget * 0.84));
    drawH = Math.min(Math.round(H * 0.34), Math.round(targetW / ar));
    drawW = Math.max(16, Math.round(drawH * ar));
  } else {
    const fit = Math.min(baseTarget / iw, baseTarget / ih);
    drawW = Math.max(18, Math.round(iw * fit));
    drawH = Math.max(18, Math.round(ih * fit));
  }

  let outerW = drawW;
  let outerH = drawH;
  const padX = Math.max(10, Math.round(minSide * 0.018));
  const padY = Math.max(8, Math.round(minSide * 0.014));

  if (backdrop === 'glass-circle') {
    const circleSide = Math.round(Math.max(drawW, drawH) + padX * 2);
    outerW = circleSide;
    outerH = circleSide;
  } else if (backdrop !== 'none') {
    outerW = drawW + padX * 2;
    outerH = drawH + padY * 2;
  }

  const marginPx = Math.round((marginPct / 100) * minSide);

  let cx = marginPx + outerW / 2;
  let cy = marginPx + outerH / 2;

  if (pos === 'top-right') {
    cx = W - marginPx - outerW / 2;
    cy = marginPx + outerH / 2;
  } else if (pos === 'top-center') {
    cx = W / 2;
    cy = marginPx + outerH / 2;
  } else if (pos === 'bottom-left') {
    cx = marginPx + outerW / 2;
    cy = H - marginPx - outerH / 2;
  } else if (pos === 'bottom-right') {
    cx = W - marginPx - outerW / 2;
    cy = H - marginPx - outerH / 2;
  } else if (pos === 'bottom-center') {
    cx = W / 2;
    cy = H - marginPx - outerH / 2;
  }

  // ضمان بقاء الشعار داخل حدود الصورة دائماً مهما كانت النسبة
  cx = Math.max(outerW / 2 + 8, Math.min(W - outerW / 2 - 8, cx));
  cy = Math.max(outerH / 2 + 8, Math.min(H - outerH / 2 - 8, cy));

  const cardRad = Math.round(Math.min(outerW, outerH) * 0.24);

  if (backdrop === 'glass-rounded' || backdrop === 'glass-circle') {
    drawFrostedGlassPanel(ctx, sourceCanvas, {
      cx,
      cy,
      w: outerW,
      h: outerH,
      rotation: 0,
      shape: backdrop === 'glass-circle' ? 'circle' : 'rect',
      radiusPx: cardRad,
      tintId: 'frost',
      opacityPct: Math.round(opacity * 88),
      blurPx: 14 * scaleFactor,
      borderWidth: 1.8 * scaleFactor,
    });
  } else if (backdrop === 'solid-light' || backdrop === 'solid-dark') {
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.shadowColor = 'rgba(15, 10, 20, 0.24)';
    ctx.shadowBlur = 18 * scaleFactor;
    ctx.shadowOffsetY = 5 * scaleFactor;
    traceRoundedRect(ctx, cx - outerW / 2, cy - outerH / 2, outerW, outerH, cardRad);
    ctx.fillStyle =
      backdrop === 'solid-dark' ? 'rgba(18, 12, 20, 0.8)' : 'rgba(255, 255, 255, 0.92)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, 1.8 * scaleFactor);
    ctx.strokeStyle =
      backdrop === 'solid-dark' ? 'rgba(255, 255, 255, 0.24)' : 'rgba(225, 29, 72, 0.16)';
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.globalAlpha = opacity;
  if (backdrop === 'none' && watermark.shadow !== false) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.34)';
    ctx.shadowBlur = Math.max(6, 14 * scaleFactor);
    ctx.shadowOffsetY = Math.max(2, 4 * scaleFactor);
  }
  ctx.drawImage(logoImg, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
  ctx.restore();
}

// =============================================================================
// 8. المحرك الرئيسي لرسم المشهد الكامل على Canvas
// =============================================================================

function hexToRgbaSafe(hex, alpha = 1) {
  const clean = String(hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(18, 8, 16, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(2)})`;
}

export async function renderStudioSceneToCanvas(canvas, scene, options = {}) {
  if (!(canvas instanceof HTMLCanvasElement) || !scene) return { hitBoxes: [] };

  const W = Math.max(320, Math.min(2400, Number(scene.width) || 1080));
  const H = Math.max(320, Math.min(2400, Number(scene.height) || 1080));
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return { hitBoxes: [] };

  const scaleFactor = Math.min(W, H) / 1080;
  const hitBoxes = [];
  const bg = scene.background || {};

  ctx.clearRect(0, 0, W, H);

  // ---------------------------------------------------------------------------
  // 1) طبقة الخلفية (تظهر خلف القوالب المفرّغة والصور التراكبية)
  // ---------------------------------------------------------------------------
  if (bg.mode === 'solid') {
    ctx.fillStyle = bg.colorStart || '#ffffff';
    ctx.fillRect(0, 0, W, H);
  } else if (bg.mode === 'gradient') {
    const rad = ((Number(bg.angle ?? 145)) * Math.PI) / 180;
    const gx = Math.cos(rad) * (W / 2);
    const gy = Math.sin(rad) * (H / 2);
    const grad = ctx.createLinearGradient(W / 2 - gx, H / 2 - gy, W / 2 + gx, H / 2 + gy);
    grad.addColorStop(0, bg.colorStart || '#ffffff');
    grad.addColorStop(1, bg.colorEnd || '#ffe4e6');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    if (bg.orbColor) {
      const orb = ctx.createRadialGradient(W * 0.16, H * 0.14, 12, W * 0.16, H * 0.14, W * 0.58);
      orb.addColorStop(0, hexToRgbaSafe(bg.orbColor, 0.22));
      orb.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = orb;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // صورة الخلفية الرسمية (تظهر خلف أي قالب PNG مفرغ)
  if (bg.imageUrl) {
    const bgImg = await loadImageCached(bg.imageUrl);
    if (bgImg) {
      ctx.save();
      const filterParts = [];
      if (Number(bg.imageBrightness ?? 100) !== 100) {
        filterParts.push(`brightness(${Number(bg.imageBrightness)}%)`);
      }
      if (Number(bg.imageContrast ?? 100) !== 100) {
        filterParts.push(`contrast(${Number(bg.imageContrast)}%)`);
      }
      if (Number(bg.imageBlur || 0) > 0) {
        filterParts.push(`blur(${Number(bg.imageBlur)}px)`);
      }
      if ('filter' in ctx && filterParts.length > 0) {
        ctx.filter = filterParts.join(' ');
      }

      const iw = bgImg.naturalWidth || bgImg.width || 1;
      const ih = bgImg.naturalHeight || bgImg.height || 1;
      const baseRatio = Math.max(W / iw, H / ih);
      const userScale = Math.max(0.4, (Number(bg.imageScale) || 100) / 100);
      const dw = iw * baseRatio * userScale;
      const dh = ih * baseRatio * userScale;
      const dx = (W - dw) / 2 + ((Number(bg.imageOffsetX) || 0) / 100) * W * 0.5;
      const dy = (H - dh) / 2 + ((Number(bg.imageOffsetY) || 0) / 100) * H * 0.5;
      ctx.drawImage(bgImg, dx, dy, dw, dh);
      ctx.restore();
    }
  }

  // طبقة تعتيم وتدرّج الخلفية لوضوح النصوص
  const ovAlpha = Math.max(0, Math.min(1, (Number(bg.overlayOpacity) || 0) / 100));
  if (ovAlpha > 0 && bg.overlayStyle !== 'none') {
    const ovHex = bg.overlayColor || '#120810';
    if (bg.overlayStyle === 'full') {
      ctx.fillStyle = hexToRgbaSafe(ovHex, ovAlpha);
      ctx.fillRect(0, 0, W, H);
    } else if (bg.overlayStyle === 'top-bottom') {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, hexToRgbaSafe(ovHex, Math.min(0.92, ovAlpha * 0.85)));
      g.addColorStop(0.32, hexToRgbaSafe(ovHex, 0.04));
      g.addColorStop(0.65, hexToRgbaSafe(ovHex, 0.14));
      g.addColorStop(1, hexToRgbaSafe(ovHex, Math.min(0.95, ovAlpha + 0.12)));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else {
      const g = ctx.createLinearGradient(0, H * 0.25, 0, H);
      g.addColorStop(0, hexToRgbaSafe(ovHex, 0.02));
      g.addColorStop(0.55, hexToRgbaSafe(ovHex, ovAlpha * 0.58));
      g.addColorStop(1, hexToRgbaSafe(ovHex, Math.min(0.95, ovAlpha + 0.12)));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // ---------------------------------------------------------------------------
  // 2) رسم الطبقات الحرة بالترتيب (من الأسفل للأعلى)
  // ---------------------------------------------------------------------------
  const layers = Array.isArray(scene.layers) ? scene.layers : [];

  for (const layer of layers) {
    if (!layer || layer.visible === false) continue;

    // --- طبقة صورة تراكبية أو قالب مفرّغ ---
    if (layer.type === 'image') {
      if (!layer.src) continue;
      const img = await loadImageCached(layer.src);
      if (!img) continue;

      const iw = img.naturalWidth || img.width || 1;
      const ih = img.naturalHeight || img.height || 1;
      const ratio =
        layer.maskShape === 'circle' || layer.maskShape === 'diamond' || layer.maskShape === 'hexagon'
          ? 1
          : Number(layer.aspectRatio) || iw / ih;

      const boxW = Math.round((Math.max(6, Number(layer.widthPct) || 56) / 100) * W);
      const boxH = Math.max(24, Math.round(boxW / Math.max(0.15, ratio)));
      const cx = Math.round(((Number(layer.x) ?? 50) / 100) * W);
      const cy = Math.round(((Number(layer.y) ?? 50) / 100) * H);
      const rot = Number(layer.rotation) || 0;
      const opacity = Math.max(0.05, Math.min(1, Number(layer.opacity ?? 100) / 100));
      const radPx = Math.round((Math.max(0, Math.min(50, Number(layer.borderRadius) || 0)) / 100) * Math.min(boxW, boxH));
      const gf = layer.glassFrame || {};

      let outerW = boxW;
      let outerH = boxH;

      // رسم الإطار الزجاجي الضبابي حول الصورة التراكبية عند تفعيله
      if (gf.enabled) {
        const padPx = Math.round((Number(gf.padding ?? 16)) * scaleFactor);
        outerW = boxW + padPx * 2;
        outerH = boxH + padPx * 2;
        const outerRad = radPx + Math.round(padPx * 0.72);

        drawFrostedGlassPanel(ctx, canvas, {
          cx,
          cy,
          w: outerW,
          h: outerH,
          rotation: rot,
          shape: layer.maskShape || 'rect',
          radiusPx: outerRad,
          tintId: gf.tint || 'frost',
          opacityPct: gf.opacity ?? 82,
          blurPx: (Number(gf.blur ?? 14)) * scaleFactor,
          borderWidth: (Number(gf.borderWidth ?? 2)) * scaleFactor,
        });
      }

      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.translate(cx, cy);
      if (rot) ctx.rotate((rot * Math.PI) / 180);

      const x = -boxW / 2;
      const y = -boxH / 2;
      const shadowBlur = Math.max(0, Number(layer.shadowBlur) || 0) * scaleFactor;

      if (shadowBlur > 0 && !gf.enabled && !layer.isTemplateImage) {
        ctx.save();
        ctx.shadowColor = 'rgba(15, 10, 20, 0.34)';
        ctx.shadowBlur = shadowBlur;
        ctx.shadowOffsetY = Math.round(shadowBlur * 0.28);
        traceMaskPath(ctx, layer.maskShape || 'rect', x, y, boxW, boxH, radPx);
        ctx.fillStyle = 'rgba(0,0,0,0.01)';
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      traceMaskPath(ctx, layer.maskShape || 'rect', x, y, boxW, boxH, radPx);
      ctx.clip();
      if (layer.flipX || layer.flipY) {
        ctx.scale(layer.flipX ? -1 : 1, layer.flipY ? -1 : 1);
      }
      drawImageInsideBox(ctx, img, x, y, boxW, boxH, layer.fitMode || 'cover');
      ctx.restore();

      const bw = Math.max(0, Number(layer.borderWidth) || 0) * scaleFactor;
      if (bw > 0) {
        traceMaskPath(ctx, layer.maskShape || 'rect', x, y, boxW, boxH, radPx);
        ctx.lineWidth = bw;
        ctx.strokeStyle = layer.borderColor || '#ffffff';
        ctx.stroke();
      }

      ctx.restore();

      hitBoxes.push({
        id: layer.id,
        type: 'image',
        locked: Boolean(layer.locked),
        xPx: cx - outerW / 2,
        yPx: cy - outerH / 2,
        wPx: outerW,
        hPx: outerH,
        rotation: rot,
      });
      continue;
    }

    // --- طبقة مورد متجه عصري (أيقونة تواصل / عنصر تحريري) ---
    if (layer.type === 'vector') {
      const spec = getVectorSpecById(layer.vectorId);
      const vecImg = await loadVectorRasterImage(spec.id, layer.color || '#ffffff');
      if (!vecImg) continue;

      const vbParts = spec.viewBox.split(/\s+/).map(Number);
      const vbAspect = vbParts.length === 4 && vbParts[3] > 0 ? vbParts[2] / vbParts[3] : 1;
      const boxW = Math.round((Math.max(4, Number(layer.sizePct) || 12) / 100) * W);
      const boxH =
        layer.badgeStyle && layer.badgeStyle !== 'none'
          ? boxW
          : Math.max(16, Math.round(boxW / Math.max(0.2, vbAspect)));

      const cx = Math.round(((Number(layer.x) ?? 50) / 100) * W);
      const cy = Math.round(((Number(layer.y) ?? 50) / 100) * H);
      const rot = Number(layer.rotation) || 0;
      const opacity = Math.max(0.05, Math.min(1, Number(layer.opacity ?? 100) / 100));
      const bStyle = layer.badgeStyle || 'none';

      if (bStyle === 'glass-circle' || bStyle === 'glass-rounded') {
        drawFrostedGlassPanel(ctx, canvas, {
          cx,
          cy,
          w: boxW,
          h: boxH,
          rotation: rot,
          shape: bStyle === 'glass-circle' ? 'circle' : 'rect',
          radiusPx: Math.round(boxW * 0.24),
          tintId: 'frost',
          opacityPct: 86,
          blurPx: 12 * scaleFactor,
          borderWidth: 1.8 * scaleFactor,
        });
      }

      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.translate(cx, cy);
      if (rot) ctx.rotate((rot * Math.PI) / 180);

      if (bStyle === 'solid-circle' || bStyle === 'solid-rounded') {
        ctx.save();
        if (layer.shadowBlur > 0) {
          ctx.shadowColor = 'rgba(0,0,0,0.28)';
          ctx.shadowBlur = layer.shadowBlur * scaleFactor;
          ctx.shadowOffsetY = 4 * scaleFactor;
        }
        traceMaskPath(
          ctx,
          bStyle === 'solid-circle' ? 'circle' : 'rect',
          -boxW / 2,
          -boxH / 2,
          boxW,
          boxH,
          Math.round(boxW * 0.24)
        );
        ctx.fillStyle = layer.badgeColor || '#e11d48';
        ctx.fill();
        ctx.restore();
      }

      const innerScale = bStyle !== 'none' ? 0.56 : 1;
      const drawW = Math.round(boxW * innerScale);
      const drawH = Math.round(boxH * innerScale);

      if (bStyle === 'none' && layer.shadowBlur > 0) {
        ctx.shadowColor = 'rgba(0,0,0,0.34)';
        ctx.shadowBlur = layer.shadowBlur * scaleFactor;
        ctx.shadowOffsetY = 3 * scaleFactor;
      }

      drawImageInsideBox(ctx, vecImg, -drawW / 2, -drawH / 2, drawW, drawH, 'contain');
      ctx.restore();

      hitBoxes.push({
        id: layer.id,
        type: 'vector',
        locked: Boolean(layer.locked),
        xPx: cx - boxW / 2,
        yPx: cy - boxH / 2,
        wPx: boxW,
        hPx: boxH,
        rotation: rot,
      });
      continue;
    }

    // --- طبقة نص حر ---
    if (layer.type === 'text') {
      const textStr = String(layer.text || '');
      if (!textStr.trim()) continue;

      await ensureStudioFontReady(layer.fontFamily);
      const fontStack = resolveFontStack(layer.fontFamily);
      const fontSize = Math.round(Math.max(12, Math.min(220, Number(layer.fontSize) || 54)) * scaleFactor);
      const lineH = Math.round(fontSize * Math.max(0.95, Math.min(2.2, Number(layer.lineHeight) || 1.38)));
      const weight = String(layer.fontWeight || '800');
      const italicPrefix = layer.italic ? 'italic ' : '';
      const fontStr = `${italicPrefix}${weight} ${fontSize}px ${fontStack}`;
      const align = ['right', 'center', 'left'].includes(layer.align) ? layer.align : 'center';
      const maxW = Math.round((Math.max(20, Math.min(96, Number(layer.maxWidthPct) || 84)) / 100) * W);

      const cx = Math.round(((Number(layer.x) ?? 50) / 100) * W);
      const cy = Math.round(((Number(layer.y) ?? 50) / 100) * H);
      const rot = Number(layer.rotation) || 0;
      const opacity = Math.max(0.05, Math.min(1, Number(layer.opacity ?? 100) / 100));
      const strokeW = Math.max(0, Number(layer.strokeWidth) || 0) * scaleFactor;
      const shadowBlur = Math.max(0, Number(layer.shadowBlur) || 0) * scaleFactor;
      const shadowOffX = Math.round((Number(layer.shadowOffsetX) || 0) * scaleFactor);
      const shadowOffY = Math.round((Number(layer.shadowOffsetY ?? 4)) * scaleFactor);
      const letterSpacing = Number(layer.letterSpacing) || 0;
      const curve = Math.max(-100, Math.min(100, Number(layer.curve) || 0));

      ctx.save();
      ctx.direction = 'rtl';
      ctx.font = fontStr;
      if ('letterSpacing' in ctx && letterSpacing) {
        ctx.letterSpacing = `${letterSpacing}px`;
      }
      const lines = wrapArabicLines(ctx, textStr, maxW, 12);
      if (lines.length === 0) {
        ctx.restore();
        continue;
      }

      let maxMeasured = 0;
      for (const ln of lines) {
        maxMeasured = Math.max(maxMeasured, ctx.measureText(ln).width);
      }

      const padX = Math.round((Number(layer.bgPadding ?? 18) + 8) * scaleFactor);
      const padY = Math.round((Number(layer.bgPadding ?? 18) * 0.72) * scaleFactor);
      const contentH = lines.length * lineH;
      const boxW = Math.min(W - 20, Math.max(88, maxMeasured + padX * 2));
      const boxH = Math.max(fontSize + padY, contentH + padY * 2 - Math.round(fontSize * 0.18));
      const bgRad = Math.round((Number(layer.bgRadius ?? 18)) * scaleFactor);
      ctx.restore();

      // خلفية زجاجية حقيقية للنص إذا اختيرت
      if (layer.bgMode === 'glass' && curve === 0) {
        drawFrostedGlassPanel(ctx, canvas, {
          cx,
          cy,
          w: boxW,
          h: boxH,
          rotation: rot,
          shape: 'rect',
          radiusPx: bgRad,
          tintId: layer.glassTint || 'frost',
          opacityPct: 86,
          blurPx: 14 * scaleFactor,
          borderWidth: 1.8 * scaleFactor,
        });
      }

      ctx.save();
      ctx.direction = 'rtl';
      ctx.globalAlpha = opacity;
      ctx.font = fontStr;
      ctx.textBaseline = 'top';
      ctx.textAlign = align;
      if ('letterSpacing' in ctx && letterSpacing) {
        ctx.letterSpacing = `${letterSpacing}px`;
      }

      if (rot) {
        ctx.translate(cx, cy);
        ctx.rotate((rot * Math.PI) / 180);
        ctx.translate(-cx, -cy);
      }

      if (curve !== 0) {
        drawCurvedArabicText(ctx, {
          lines,
          fontStr,
          fontSize,
          lineH,
          color: layer.color || '#1e161d',
          strokeW,
          strokeColor: layer.strokeColor || '#0f080e',
          shadowBlur,
          shadowOffsetX: shadowOffX,
          shadowOffsetY: shadowOffY,
          shadowColor: layer.shadowColor || 'rgba(0,0,0,0.36)',
          underline: Boolean(layer.underline),
          letterSpacing,
          centerX: cx,
          centerY: cy,
          curve,
          maxW: Math.min(maxW, maxMeasured + 28),
        });
      } else {
        if (layer.bgMode === 'solid' && layer.bgColor && layer.bgColor !== 'transparent') {
          ctx.save();
          ctx.shadowColor = 'rgba(0,0,0,0.22)';
          ctx.shadowBlur = 12 * scaleFactor;
          ctx.shadowOffsetY = 4 * scaleFactor;
          traceRoundedRect(ctx, cx - boxW / 2, cy - boxH / 2, boxW, boxH, bgRad);
          ctx.fillStyle = layer.bgColor;
          ctx.fill();
          ctx.restore();
        }

        if (shadowBlur > 0) {
          ctx.shadowColor = layer.shadowColor || 'rgba(0,0,0,0.36)';
          ctx.shadowBlur = shadowBlur;
          ctx.shadowOffsetX = shadowOffX;
          ctx.shadowOffsetY = shadowOffY;
        }

        if (strokeW > 0) {
          ctx.lineWidth = strokeW * 1.6;
          ctx.strokeStyle = layer.strokeColor || '#0f080e';
          ctx.lineJoin = 'round';
        }

        const topY = cy - contentH / 2;
        let anchorX = cx;
        if (align === 'right') anchorX = cx + boxW / 2 - padX;
        else if (align === 'left') anchorX = cx - boxW / 2 + padX;

        ctx.fillStyle = layer.color || '#1e161d';
        for (let i = 0; i < lines.length; i += 1) {
          const ly = topY + i * lineH;
          if (strokeW > 0) ctx.strokeText(lines[i], anchorX, ly, maxW);
          ctx.fillText(lines[i], anchorX, ly, maxW);

          if (layer.underline && lines[i]) {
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
      }

      ctx.restore();

      hitBoxes.push({
        id: layer.id,
        type: 'text',
        locked: Boolean(layer.locked),
        xPx: cx - boxW / 2,
        yPx: cy - boxH / 2,
        wPx: boxW,
        hPx: boxH,
        rotation: rot,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 3) طبقة الشعار المتكيّف التلقائي (تظهر فوق التصميم وتُحفظ في التصدير)
  // ---------------------------------------------------------------------------
  await drawAdaptiveWatermarkLayer(ctx, canvas, {
    W,
    H,
    watermark: scene.watermark,
  });

  // ---------------------------------------------------------------------------
  // 4) خطوط المحاذاة المغناطيسية وإطار التحديد (في المعاينة الحية فقط — لا تُصدّر)
  // ---------------------------------------------------------------------------
  if (!options.forExport) {
    const guides = options.snapGuides;
    if (guides) {
      ctx.save();
      ctx.lineWidth = Math.max(2, 2.2 * scaleFactor);
      ctx.setLineDash([10 * scaleFactor, 8 * scaleFactor]);
      ctx.strokeStyle = 'rgba(225, 29, 72, 0.78)';
      if (guides.x !== null && guides.x !== undefined) {
        const gx = (guides.x / 100) * W;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
        ctx.stroke();
      }
      if (guides.y !== null && guides.y !== undefined) {
        const gy = (guides.y / 100) * H;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(W, gy);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (options.selectedLayerId) {
      const selBox = hitBoxes.find((b) => b.id === options.selectedLayerId);
      if (selBox) {
        const pad = Math.round(10 * scaleFactor);
        const x = selBox.xPx - pad;
        const y = selBox.yPx - pad;
        const w = selBox.wPx + pad * 2;
        const h = selBox.hPx + pad * 2;
        const cx = x + w / 2;
        const cy = y + h / 2;
        const strokeCol = selBox.locked ? '#d97706' : '#e11d48';

        ctx.save();
        if (selBox.rotation) {
          ctx.translate(cx, cy);
          ctx.rotate((selBox.rotation * Math.PI) / 180);
          ctx.translate(-cx, -cy);
        }

        ctx.lineWidth = Math.max(2.5, 3 * scaleFactor);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.strokeRect(x, y, w, h);

        ctx.setLineDash([Math.round(12 * scaleFactor), Math.round(8 * scaleFactor)]);
        ctx.strokeStyle = strokeCol;
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);

        const r = Math.max(7, Math.round(9.5 * scaleFactor));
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
          ctx.lineWidth = Math.max(2, 2.8 * scaleFactor);
          ctx.strokeStyle = strokeCol;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  return { hitBoxes };
}

// === END OF js/views/notebook/studio-engine.js ===
