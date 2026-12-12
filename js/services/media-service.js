// =============================================================================
// خدمة إدارة وضغط الوسائط الذكية — استوديو حجرية برس (Hujariya Press)
// تحويل تلقائي إلى WebP، حفظ شفافية PNG عند الطلب، فحص بصمة SHA-256،
// الرفع المنضبط إلى R2، والتحميل المحلي المباشر للملفات على الهاتف
// =============================================================================

import {
  checkMediaHashOnBridge,
  deleteMediaFromBridge,
  listMediaFromBridge,
  uploadMediaToBridge,
} from '../config/bridge-client.js';
import { BRIDGE_CONFIG } from '../config/constants.js';

const RASTER_COMPRESSIBLE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

const ALLOWED_IMAGE_TYPES = new Set([
  ...RASTER_COMPRESSIBLE_TYPES,
  'image/gif',
  'image/svg+xml',
]);

const ALLOWED_FONT_EXTENSIONS = ['.woff2', '.woff', '.ttf', '.otf'];

let webpEncodeSupportCache = null;

// =============================================================================
// 1. أدوات التحقق وتسمية الملفات وحساب بصمة SHA-256 والتحميل المباشر
// =============================================================================

/**
 * فحص دعم المتصفح الحالي لتصدير الصور بصيغة WebP عبر Canvas.
 */
function supportsWebpEncoding() {
  if (webpEncodeSupportCache !== null) return webpEncodeSupportCache;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const dataUrl = canvas.toDataURL('image/webp');
    webpEncodeSupportCache =
      typeof dataUrl === 'string' && dataUrl.startsWith('data:image/webp');
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    webpEncodeSupportCache = false;
  }
  return webpEncodeSupportCache;
}

/**
 * تنظيف اسم الملف وتحديث امتداده بما يوافق الصيغة النهائية.
 */
function buildCleanFileName(originalName, mimeType) {
  const extMap = {
    'image/webp': 'webp',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'font/woff2': 'woff2',
    'font/woff': 'woff',
    'font/ttf': 'ttf',
    'font/otf': 'otf',
  };

  const ext = extMap[mimeType] || 'webp';
  const raw = String(originalName || 'image').trim();
  const base = raw
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);

  return `${base || 'hp-media'}.${ext}`;
}

/**
 * تنزيل ملف (Blob) مباشرة إلى جهاز المستخدم دون فتح أي رابط خارجي.
 */
export function downloadBlobDirectly(blob, fileName = 'hujariyapress-design.png') {
  if (!(blob instanceof Blob)) {
    throw new Error('لا يوجد ملف صالح للتحميل المباشر.');
  }

  const safeFileName = buildCleanFileName(fileName, blob.type || 'image/png');
  const blobUrl = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = safeFileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // مهلة كافية لمتصفحات أندرويد ومدير التنزيلات قبل تحرير الرابط المحلي
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {
      // تجاهل
    }
  }, 15000);

  return { ok: true, fileName: safeFileName, size: blob.size };
}

/**
 * حساب بصمة SHA-256 بصيغة ست عشرية (Hex) متوافقة مع media_index في Firestore.
 */
export async function computeFileSha256(blobOrFile) {
  if (!blobOrFile || typeof blobOrFile.arrayBuffer !== 'function') {
    return '';
  }

  if (!window.crypto || !window.crypto.subtle) {
    return '';
  }

  try {
    const buffer = await blobOrFile.arrayBuffer();
    const digest = await window.crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return '';
  }
}

/**
 * تحميل ملف صورة في الذاكرة واستخراج أبعاده الحقيقية مع تنظيف ObjectURL فوراً.
 */
function decodeImageFile(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
    };

    img.onload = () => {
      cleanup();
      const width = img.naturalWidth || img.width || 0;
      const height = img.naturalHeight || img.height || 0;
      if (!width || !height) {
        reject(new Error('تعذّر قراءة أبعاد الصورة المختارة.'));
        return;
      }
      resolve({ img, width, height });
    };

    img.onerror = () => {
      cleanup();
      reject(new Error('تعذّر فك ترميز الصورة. تأكد من أن الملف صورة صالحة غير تالفة.'));
    };

    img.src = objectUrl;
  });
}

/**
 * تحويل Canvas إلى Blob مع دعم الوعد الآمن.
 */
function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (blob) => resolve(blob || null),
        mimeType,
        quality
      );
    } catch {
      resolve(null);
    }
  });
}

// =============================================================================
// 2. محرك ضغط وتحويل الصور إلى WebP أو PNG على الهاتف (مع حماية الرام)
// =============================================================================

/**
 * ضغط صورة وتحجيمها ذكياً دون الإخلال بنسبة العرض إلى الارتفاع.
 */
export async function optimizeImageForUpload(
  file,
  {
    maxWidth = 1600,
    maxHeight = 1600,
    quality = 0.84,
    preserveFormat = false,
  } = {}
) {
  if (!(file instanceof Blob)) {
    throw new Error('لم يتم تمرير ملف صورة صالح للمعالجة.');
  }

  const originalSize = Number(file.size) || 0;
  const originalType = (file.type || '').toLowerCase();
  const originalName = file.name || 'media.webp';

  if (originalSize <= 0) {
    throw new Error('الملف المختار فارغ ولا يمكن رفعه.');
  }

  if (originalType && !ALLOWED_IMAGE_TYPES.has(originalType)) {
    throw new Error('نوع الملف غير مدعوم. يُسمح برفع الصور بصيغ WebP وJPG وPNG وGIF وSVG.');
  }

  // لا يُعاد ترميز SVG أو GIF المتحرك أو الملفات المطلوب حفظ صيغتها وشفافيتها
  if (
    preserveFormat ||
    originalType === 'image/svg+xml' ||
    originalType === 'image/gif'
  ) {
    if (originalSize > BRIDGE_CONFIG.maxUploadBytes) {
      throw new Error('حجم الملف يتجاوز الحد الأقصى المسموح به (15 ميجابايت).');
    }

    let width = null;
    let height = null;
    try {
      const decoded = await decodeImageFile(file);
      width = decoded.width;
      height = decoded.height;
    } catch {
      // تجاهل أبعاد SVG عند غياب viewBox صريح
    }

    return {
      blob: file,
      fileName: buildCleanFileName(originalName, originalType || 'image/webp'),
      mimeType: originalType || 'image/webp',
      width,
      height,
      size: originalSize,
      originalSize,
      compressed: false,
      savedBytes: 0,
    };
  }

  const { img, width: srcWidth, height: srcHeight } = await decodeImageFile(file);

  const scale = Math.min(1, maxWidth / srcWidth, maxHeight / srcHeight);
  const targetWidth = Math.max(1, Math.round(srcWidth * scale));
  const targetHeight = Math.max(1, Math.round(srcHeight * scale));

  // إذا كانت الصورة أصلاً بصيغة WebP وبأبعاد مناسبة وحجم خفيف (< 280 ك.ب) نرفعها كما هي
  if (
    originalType === 'image/webp' &&
    scale === 1 &&
    originalSize <= 280 * 1024
  ) {
    return {
      blob: file,
      fileName: buildCleanFileName(originalName, 'image/webp'),
      mimeType: 'image/webp',
      width: srcWidth,
      height: srcHeight,
      size: originalSize,
      originalSize,
      compressed: false,
      savedBytes: 0,
    };
  }

  const useWebp = supportsWebpEncoding();
  const targetMime = useWebp ? 'image/webp' : 'image/jpeg';

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d', { alpha: useWebp });
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    throw new Error('تعذّر تهيئة محرك معالجة الصور في المتصفح.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (!useWebp) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  }

  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  let outputBlob = await canvasToBlob(canvas, targetMime, quality);

  if (outputBlob && outputBlob.size > 3.5 * 1024 * 1024) {
    const tighterBlob = await canvasToBlob(canvas, targetMime, Math.max(0.68, quality - 0.12));
    if (tighterBlob && tighterBlob.size < outputBlob.size) {
      outputBlob = tighterBlob;
    }
  }

  canvas.width = 0;
  canvas.height = 0;

  if (!outputBlob) {
    if (originalSize > BRIDGE_CONFIG.maxUploadBytes) {
      throw new Error('حجم الصورة يتجاوز الحد المسموح به وتعذّر ضغطها تلقائياً.');
    }
    return {
      blob: file,
      fileName: buildCleanFileName(originalName, originalType || 'image/jpeg'),
      mimeType: originalType || 'image/jpeg',
      width: srcWidth,
      height: srcHeight,
      size: originalSize,
      originalSize,
      compressed: false,
      savedBytes: 0,
    };
  }

  const keepOriginal =
    scale === 1 &&
    outputBlob.size >= originalSize &&
    (originalType === 'image/webp' || originalType === 'image/jpeg');

  const finalBlob = keepOriginal ? file : outputBlob;
  const finalMime = keepOriginal ? originalType : targetMime;
  const finalSize = finalBlob.size;

  if (finalSize > BRIDGE_CONFIG.maxUploadBytes) {
    throw new Error('حجم الصورة ما زال أكبر من الحد الأقصى المسموح به (15 ميجابايت) حتى بعد الضغط.');
  }

  return {
    blob: finalBlob,
    fileName: buildCleanFileName(originalName, finalMime),
    mimeType: finalMime,
    width: targetWidth,
    height: targetHeight,
    size: finalSize,
    originalSize,
    compressed: !keepOriginal,
    savedBytes: Math.max(0, originalSize - finalSize),
  };
}

// =============================================================================
// 3. توحيد استجابة الجسر السحابي والرفع الذكي مع منع التكرار
// =============================================================================

function normalizeBridgeMediaResponse(payload, fallback = {}) {
  const record =
    payload?.media ||
    payload?.item ||
    payload?.file ||
    payload?.data ||
    payload ||
    {};

  const key = String(record.key || record.r2Key || fallback.key || '').trim();
  let url = String(record.url || record.publicUrl || fallback.url || '').trim();

  if (!url && key && BRIDGE_CONFIG.r2PublicUrl) {
    const cleanBase = BRIDGE_CONFIG.r2PublicUrl.replace(/\/+$/g, '');
    const cleanKey = key.replace(/^\/+/, '');
    url = `${cleanBase}/${cleanKey}`;
  }

  return {
    url,
    key,
    sha256: String(record.sha256 || fallback.sha256 || '').trim(),
    width: Number(record.width || fallback.width || 0) || null,
    height: Number(record.height || fallback.height || 0) || null,
    size: Number(record.size || fallback.size || 0) || 0,
    originalSize: Number(fallback.originalSize || record.size || 0) || 0,
    mimeType: String(record.contentType || record.mimeType || fallback.mimeType || 'image/webp'),
    originalName: String(record.originalName || fallback.originalName || ''),
    deduplicated: Boolean(payload?.deduplicated || payload?.exists || fallback.deduplicated),
    compressed: Boolean(fallback.compressed),
    savedBytes: Number(fallback.savedBytes || 0) || 0,
  };
}

/**
 * المسار الموحّد لرفع أي صورة إلى مخزن R2 عبر الجسر السحابي.
 */
export async function uploadImageSmart(
  fileOrBlob,
  {
    folder = 'posts',
    originalName = '',
    maxWidth = 1600,
    maxHeight = 1600,
    quality = 0.84,
    replaceKey = '',
    skipDedupe = false,
    preserveFormat = false,
    signal = null,
    onStage = null,
  } = {}
) {
  const reportStage = (stage, label) => {
    if (typeof onStage === 'function') {
      try {
        onStage(stage, label);
      } catch {
        // تجاهل
      }
    }
  };

  reportStage('compress', 'جارٍ ضغط الصورة وتحسينها...');
  const optimized = await optimizeImageForUpload(fileOrBlob, {
    maxWidth,
    maxHeight,
    quality,
    preserveFormat,
  });

  const finalName = originalName
    ? buildCleanFileName(originalName, optimized.mimeType)
    : optimized.fileName;

  reportStage('hash', 'جارٍ فحص بصمة الصورة لمنع التكرار...');
  const sha256 = await computeFileSha256(optimized.blob);

  if (sha256 && !skipDedupe && !replaceKey) {
    try {
      const checkRes = await checkMediaHashOnBridge(sha256);
      const exists = Boolean(checkRes && (checkRes.exists === true || checkRes.found === true));
      if (exists) {
        const normalized = normalizeBridgeMediaResponse(checkRes, {
          sha256,
          width: optimized.width,
          height: optimized.height,
          size: optimized.size,
          originalSize: optimized.originalSize,
          mimeType: optimized.mimeType,
          originalName: finalName,
          deduplicated: true,
          compressed: optimized.compressed,
          savedBytes: optimized.savedBytes,
        });

        if (normalized.url) {
          reportStage('done', 'الصورة موجودة مسبقاً في المخزن؛ تم ربطها فوراً.');
          return normalized;
        }
      }
    } catch {
      // في حال تعثر فحص البصمة نتابع الرفع الاعتيادي دون تعطيل الصحفي
    }
  }

  reportStage('upload', 'جارٍ رفع الصورة إلى مخزن الوسائط...');
  const uploadRes = await uploadMediaToBridge(optimized.blob, {
    folder,
    originalName: finalName,
    replaceKey,
    skipDedupe,
    width: optimized.width,
    height: optimized.height,
    signal,
  });

  const result = normalizeBridgeMediaResponse(uploadRes, {
    sha256,
    width: optimized.width,
    height: optimized.height,
    size: optimized.size,
    originalSize: optimized.originalSize,
    mimeType: optimized.mimeType,
    originalName: finalName,
    compressed: optimized.compressed,
    savedBytes: optimized.savedBytes,
  });

  if (!result.url) {
    throw new Error('اكتمل الطلب لكن الجسر السحابي لم يُرجع رابطاً عاماً للصورة.');
  }

  reportStage('done', 'تم رفع الصورة بنجاح.');
  return result;
}

/**
 * تصدير عنصر Canvas مباشرة ورفعه إلى مخزن R2 مع احترام صيغة الشفافية PNG عند طلبها.
 */
export async function uploadCanvasImage(
  canvas,
  {
    folder = 'designs',
    fileName = 'design.webp',
    mimeType = '',
    quality = 0.9,
    skipDedupe = false,
    onStage = null,
  } = {}
) {
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('عنصر اللوحة (Canvas) غير صالح للتصدير.');
  }

  const requestedMime = String(mimeType || '').trim().toLowerCase();
  let targetMime = '';

  if (requestedMime === 'image/png' || requestedMime === 'image/jpeg') {
    targetMime = requestedMime;
  } else if (requestedMime === 'image/webp') {
    targetMime = supportsWebpEncoding() ? 'image/webp' : 'image/png';
  } else {
    targetMime = supportsWebpEncoding() ? 'image/webp' : 'image/png';
  }

  let blob = await canvasToBlob(canvas, targetMime, quality);
  if (!blob && targetMime !== 'image/png') {
    targetMime = 'image/png';
    blob = await canvasToBlob(canvas, targetMime, 0.95);
  }

  if (!blob) {
    throw new Error('تعذّر تصدير التصميم من اللوحة الحالية.');
  }

  return uploadImageSmart(blob, {
    folder,
    originalName: buildCleanFileName(fileName, targetMime),
    maxWidth: canvas.width || 2400,
    maxHeight: canvas.height || 2400,
    quality,
    skipDedupe,
    preserveFormat: true,
    onStage,
  });
}

/**
 * رفع ملف خط عربي (WOFF2 / WOFF / TTF / OTF) إلى مخزن R2 للاستخدام في المونتاج والدفتر.
 */
export async function uploadFontAsset(file, { signal = null } = {}) {
  if (!(file instanceof File)) {
    throw new Error('يرجى اختيار ملف خط صالح.');
  }

  const lowerName = (file.name || '').toLowerCase();
  const validExt = ALLOWED_FONT_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!validExt) {
    throw new Error('صيغة الخط غير مدعومة. الصيغ المقبولة: WOFF2 وWOFF وTTF وOTF.');
  }

  if (file.size > BRIDGE_CONFIG.maxUploadBytes) {
    throw new Error('حجم ملف الخط يتجاوز الحد المسموح به (15 ميجابايت).');
  }

  const uploadRes = await uploadMediaToBridge(file, {
    folder: 'fonts',
    originalName: file.name,
    skipDedupe: false,
    signal,
  });

  return normalizeBridgeMediaResponse(uploadRes, {
    size: file.size,
    originalSize: file.size,
    mimeType: file.type || 'application/octet-stream',
    originalName: file.name,
  });
}

/**
 * حذف ملف وسائط من مخزن R2 وفهرس media_index عبر الجسر السحابي.
 */
export async function deleteMediaAsset({ key = '', sha256 = '' } = {}) {
  if (!key && !sha256) {
    throw new Error('يجب تحديد مفتاح الملف أو بصمته قبل الحذف.');
  }
  return deleteMediaFromBridge({ key, sha256 });
}

/**
 * استعراض ملفات الوسائط المخزنة في R2 عبر الجسر السحابي.
 */
export async function listMediaAssets({ prefix = '', cursor = '', limit = 40 } = {}) {
  return listMediaFromBridge({ prefix, cursor, limit });
}

// === END OF js/services/media-service.js ===
