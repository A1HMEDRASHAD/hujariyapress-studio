// =============================================================================
// خدمة إدارة المنشورات وحوكمة النشر — استوديو حجرية برس (Hujariya Press)
// حفظ المسودات، النشر السريع، الجدولة، المراجعة الإلزامية، وسرية اسم الكاتب
// =============================================================================

import {
  AUTHOR_VISIBILITY,
  COLLECTIONS,
  ORG_INFO,
  POST_STATUSES,
  YEMEN_GOVERNORATES,
} from '../config/constants.js';
import {
  Timestamp,
  addDoc,
  collection,
  db,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from '../config/firebase-config.js';
import {
  canViewAllPosts,
  getState,
  hasPermission,
  isAdmin,
  isForceReviewActive,
} from '../core/state.js';
import { escapeAttr, escapeHtml, normalizeToDate } from '../core/ui.js';

const GOVERNORATE_MAP = new Map(YEMEN_GOVERNORATES.map((g) => [g.id, g.name]));

// =============================================================================
// 1. أدوات النصوص، الإحصائيات، الرابط اللطيف، والتنسيق الآمن (bodyHtml)
// =============================================================================

/**
 * توليد رابط لطيف (Slug) مقروء وفريد يدعم العربية واللاتينية.
 */
export function generatePostSlug(title) {
  const base = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // إزالة التشكيل
    .replace(/[^a-z0-9\u0600-\u06FF\s-]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 68);

  const suffix = Date.now().toString(36).slice(-5);
  return base ? `${base}-${suffix}` : `post-${suffix}`;
}

/**
 * حساب عدد الكلمات والأحرف ووقت القراءة التقديري بالعربية.
 */
export function calculateReadingStats(title = '', lead = '', body = '') {
  const combined = `${title || ''} ${lead || ''} ${body || ''}`
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/[#>*_`~-]/g, ' ')
    .trim();

  const words = combined ? combined.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const charCount = String(body || '').trim().length;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 180));

  return {
    wordCount,
    charCount,
    readingMinutes,
  };
}

/**
 * استخلاص مقتطف نصي نظيف للمشاركة ومحركات البحث إذا لم يكتب الصحفي مقدمة مخصصة.
 */
export function buildSafeExcerpt(lead = '', body = '', maxLength = 220) {
  const source = String(lead || '').trim() || String(body || '').trim();
  const clean = source
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^[-*]\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trim()}…`;
}

/**
 * تنقية الروابط المضمنة داخل متن الخبر لمنع javascript: أو data: الخطرة.
 */
function sanitizeInlineUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return '';
}

/**
 * تنسيق السطر النصي الآمن (يدعم الغامق **نص** والروابط الموثوقة [نص](رابط)).
 */
function formatInlineMarkdown(rawLine) {
  let safe = escapeHtml(rawLine);

  // تنسيق النص الغامق **...**
  safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  // تنسيق الروابط [النص](https://...)
  safe = safe.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, href) => {
    const cleanHref = sanitizeInlineUrl(href);
    if (!cleanHref) return label;
    return `<a href="${escapeAttr(cleanHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  return safe;
}

/**
 * تحويل متن الدفتر المركّز إلى HTML نقي وآمن للعرض في المعاينة والموقع العام.
 */
export function renderBodyToSafeHtml(rawBody = '') {
  const text = String(rawBody || '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';

  const lines = text.split('\n');
  const htmlParts = [];
  let inList = false;

  const closeListIfOpen = () => {
    if (inList) {
      htmlParts.push('</ul>');
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      closeListIfOpen();
      continue;
    }

    // صورة داخلية بصيغة ![التعليق](https://...)
    const imgMatch = line.match(/^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/);
    if (imgMatch) {
      closeListIfOpen();
      const caption = imgMatch[1].trim();
      const url = sanitizeInlineUrl(imgMatch[2]);
      if (url) {
        htmlParts.push(
          `<figure><img src="${escapeAttr(url)}" alt="${escapeAttr(
            caption || 'صورة توضيحية'
          )}" loading="lazy">${
            caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''
          }</figure>`
        );
      }
      continue;
    }

    // عنوان فرعي رئيسي (##)
    if (line.startsWith('## ')) {
      closeListIfOpen();
      htmlParts.push(`<h2>${formatInlineMarkdown(line.slice(3).trim())}</h2>`);
      continue;
    }

    // عنوان فرعي ثانوي (###)
    if (line.startsWith('### ')) {
      closeListIfOpen();
      htmlParts.push(`<h3>${formatInlineMarkdown(line.slice(4).trim())}</h3>`);
      continue;
    }

    // اقتباس صحفي (> )
    if (line.startsWith('> ')) {
      closeListIfOpen();
      htmlParts.push(`<blockquote>${formatInlineMarkdown(line.slice(2).trim())}</blockquote>`);
      continue;
    }

    // قائمة نقطية (- أو *)
    if (/^[-*]\s+/.test(line)) {
      if (!inList) {
        htmlParts.push('<ul>');
        inList = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(line.replace(/^[-*]\s+/, '').trim())}</li>`);
      continue;
    }

    closeListIfOpen();
    htmlParts.push(`<p>${formatInlineMarkdown(line)}</p>`);
  }

  closeListIfOpen();
  return htmlParts.join('\n');
}

/**
 * تنقية مصفوفة الوسوم وإزالة التكرارات.
 */
export function normalizeTags(tagsInput) {
  const arr = Array.isArray(tagsInput)
    ? tagsInput
    : typeof tagsInput === 'string'
    ? tagsInput.split(/[,،\n]+/)
    : [];

  const unique = [];
  const seen = new Set();

  for (const item of arr) {
    const clean = String(item || '')
      .replace(/^#+/, '')
      .trim()
      .slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clean);
    if (unique.length >= 12) break;
  }

  return unique;
}

// =============================================================================
// 2. حوكمة النشر: تحديد الحالة المسموحة وهوية الكاتب وسجل التدقيق
// =============================================================================

/**
 * التحقق من إمكانية النشر المباشر للعضو الحالي (تأخذ بالاعتبار forceReview والصلاحية).
 */
export function canCurrentUserPublishDirectly(state = getState()) {
  if (isForceReviewActive(state)) return false;
  return isAdmin(state) || hasPermission('canPublishDirect', state);
}

/**
 * تحديد الحالة النهائية المسموحة للمادة قبل حفظها في Firestore.
 */
export function resolveAllowedTargetStatus(requestedStatus, state = getState()) {
  const validStatuses = new Set(Object.values(POST_STATUSES));
  const desired = validStatuses.has(requestedStatus) ? requestedStatus : POST_STATUSES.DRAFT;

  if (desired === POST_STATUSES.DRAFT || desired === POST_STATUSES.REVIEW) {
    return { finalStatus: desired, downgradedToReview: false };
  }

  if (desired === POST_STATUSES.PUBLISHED || desired === POST_STATUSES.SCHEDULED) {
    if (canCurrentUserPublishDirectly(state)) {
      return { finalStatus: desired, downgradedToReview: false };
    }
    return {
      finalStatus: POST_STATUSES.REVIEW,
      downgradedToReview: true,
    };
  }

  if (desired === POST_STATUSES.ARCHIVED) {
    if (isAdmin(state) || hasPermission('canEditOthersPosts', state) || hasPermission('canReview', state)) {
      return { finalStatus: POST_STATUSES.ARCHIVED, downgradedToReview: false };
    }
    return { finalStatus: POST_STATUSES.DRAFT, downgradedToReview: false };
  }

  return { finalStatus: POST_STATUSES.DRAFT, downgradedToReview: false };
}

/**
 * تطبيق سياسة السرية الافتراضية لاسم الكاتب:
 * الأصل الدائم «حجرية برس»، ولا يُظهر الاسم الشخصي إلا باختيار صريح.
 */
export function resolveAuthorPresentation(authorVisibility, staff, user) {
  const isPersonal = authorVisibility === AUTHOR_VISIBILITY.PERSONAL;
  const internalName =
    String(staff?.displayName || user?.displayName || ORG_INFO.defaultAuthorName).trim();

  if (isPersonal) {
    return {
      authorVisibility: AUTHOR_VISIBILITY.PERSONAL,
      publicAuthorName: internalName,
      publicAuthorTitle: String(staff?.jobTitle || '').trim(),
      publicAuthorPhotoUrl: String(staff?.photoUrl || user?.photoURL || '').trim(),
      publicAuthorUid: staff?.uid || user?.uid || null,
    };
  }

  return {
    authorVisibility: AUTHOR_VISIBILITY.INSTITUTION,
    publicAuthorName: ORG_INFO.defaultAuthorName,
    publicAuthorTitle: '',
    publicAuthorPhotoUrl: '',
    publicAuthorUid: null,
  };
}

/**
 * تسجيل حركة تدقيق غير معطّلة في studio_audit.
 */
export async function recordStudioAudit(action, details = {}) {
  const state = getState();
  const user = state.auth?.user;
  const staff = state.auth?.staff;
  if (!user?.uid) return;

  try {
    await addDoc(collection(db, COLLECTIONS.STUDIO_AUDIT), {
      action: String(action || 'unknown'),
      actorUid: user.uid,
      actorEmail: staff?.email || user.email || '',
      actorName: staff?.displayName || user.displayName || '',
      actorRole: staff?.role || '',
      details: details && typeof details === 'object' ? details : {},
      createdAt: serverTimestamp(),
    });
  } catch {
    // لا نُعطّل العمل التحريري إذا تأخر سجل التدقيق
  }
}

// =============================================================================
// 3. عمليات القراءة والإنشاء والتحديث والحذف (Firestore CRUD)
// =============================================================================

/**
 * جلب مادة محددة بواسطة معرّفها.
 */
export async function getPostById(postId) {
  const cleanId = String(postId || '').trim();
  if (!cleanId) return null;

  const snap = await getDoc(doc(db, COLLECTIONS.POSTS, cleanId));
  if (!snap.exists()) return null;

  return {
    id: snap.id,
    ...(snap.data() || {}),
  };
}

/**
 * حفظ مادة جديدة أو تحديث مادة قائمة مع تطبيق كامل قواعد الحوكمة والصلاحيات.
 */
export async function savePost(
  payload,
  {
    postId = '',
    requestedStatus = POST_STATUSES.DRAFT,
  } = {}
) {
  const state = getState();
  const user = state.auth?.user;
  const staff = state.auth?.staff;

  if (!user?.uid) {
    throw new Error('يجب تسجيل الدخول بحساب كادر نشط قبل حفظ المادة.');
  }

  const title = String(payload?.title || '').trim();
  const lead = String(payload?.lead || '').trim();
  const body = String(payload?.body || '').trim();

  const { finalStatus, downgradedToReview } = resolveAllowedTargetStatus(requestedStatus, state);
  const requiresCompleteContent =
    finalStatus === POST_STATUSES.PUBLISHED ||
    finalStatus === POST_STATUSES.SCHEDULED ||
    finalStatus === POST_STATUSES.REVIEW;

  if (requiresCompleteContent) {
    if (title.length < 6) {
      throw new Error('يرجى كتابة عنوان صحفي واضح (6 أحرف على الأقل) قبل النشر أو الإرسال للمراجعة.');
    }
    if (body.length < 25) {
      throw new Error('متن الخبر قصير جداً؛ يرجى استكمال نص المادة قبل المتابعة.');
    }
  } else if (!title && !lead && !body) {
    throw new Error('لا يمكن حفظ مسودة فارغة تماماً؛ اكتب العنوان أو جزءاً من النص أولاً.');
  }

  // التحقق من تاريخ الجدولة عند طلب الجدولة
  let scheduledAtTimestamp = null;
  if (finalStatus === POST_STATUSES.SCHEDULED) {
    const scheduledDate = normalizeToDate(payload?.scheduledFor);
    if (!scheduledDate) {
      throw new Error('يرجى تحديد تاريخ ووقت الجدولة بشكل صحيح.');
    }
    if (scheduledDate.getTime() <= Date.now() + 60 * 1000) {
      throw new Error('يجب أن يكون موعد الجدولة في المستقبل (بعد دقيقة واحدة على الأقل من الآن).');
    }
    scheduledAtTimestamp = Timestamp.fromDate(scheduledDate);
  }

  // التحقق من الوثيقة القائمة وصلاحية التعديل إن كان هناك postId
  const cleanPostId = String(postId || '').trim();
  let existingDoc = null;
  if (cleanPostId) {
    existingDoc = await getPostById(cleanPostId);
    if (!existingDoc) {
      throw new Error('المادة المطلوب تعديلها غير موجودة أو تم حذفها.');
    }
    const isOwner = existingDoc.authorUid === user.uid;
    const canEditOthers =
      isAdmin(state) || hasPermission('canEditOthersPosts', state) || hasPermission('canReview', state);

    if (!isOwner && !canEditOthers) {
      throw new Error('لا تملك صلاحية تعديل مادة كتبها صحفي آخر.');
    }
  }

  // استخلاص القسم والتصنيف والمحافظة
  const sections = state.settings?.sections || [];
  const sectionId = String(payload?.sectionId || sections[0]?.id || 'local').trim();
  const matchedSection = sections.find((s) => s.id === sectionId);
  const sectionName = matchedSection?.name || String(payload?.sectionName || 'محليات الحجرية وتعز');
  const subcategory = String(payload?.subcategory || '').trim();

  const governorateId = String(payload?.governorateId || 'taiz').trim();
  const governorateName = GOVERNORATE_MAP.get(governorateId) || '';

  // قيود الصلاحيات للخيارات الحساسة (عاجل + إعلان ممول)
  const allowBreaking = isAdmin(state) || hasPermission('canManageBreaking', state);
  const allowAds = isAdmin(state) || hasPermission('canManageAds', state);

  const isBreaking = allowBreaking ? Boolean(payload?.isBreaking) : false;
  const isSponsored = allowAds ? Boolean(payload?.isSponsored) : false;
  const sponsorName = isSponsored ? String(payload?.sponsorName || '').trim().slice(0, 120) : '';

  // الصورة البارزة
  const coverImageUrl = String(payload?.coverImageUrl || '').trim();
  const coverImageKey = String(payload?.coverImageKey || '').trim();
  const coverImageSha256 = String(payload?.coverImageSha256 || '').trim();
  const coverImageCaption = String(payload?.coverImageCaption || '').trim().slice(0, 220);

  // إحصائيات القراءة والـ HTML الآمن
  const stats = calculateReadingStats(title, lead, body);
  const bodyHtml = renderBodyToSafeHtml(body);
  const excerpt = buildSafeExcerpt(lead, body, 220);
  const tags = normalizeTags(payload?.tags);

  // هوية الكاتب للجمهور (الافتراضي: حجرية برس)
  const authorPresentation = resolveAuthorPresentation(
    payload?.authorVisibility || AUTHOR_VISIBILITY.INSTITUTION,
    staff,
    user
  );

  const safeTitle = title || 'مسودة بدون عنوان';
  const slug = existingDoc?.slug || generatePostSlug(safeTitle);

  const commonFields = {
    title: safeTitle,
    slug,
    lead,
    excerpt,
    body,
    bodyHtml,
    wordCount: stats.wordCount,
    readingMinutes: stats.readingMinutes,

    sectionId,
    sectionName,
    subcategory,
    governorateId,
    governorateName,
    sourceLabel: String(payload?.sourceLabel || '').trim().slice(0, 120),
    tags,

    coverImageUrl,
    coverImageKey,
    coverImageSha256,
    coverImageCaption,

    status: finalStatus,
    isBreaking,
    isPinned: Boolean(payload?.isPinned) && isAdmin(state),
    isSponsored,
    sponsorName,

    dossierId: String(payload?.dossierId || '').trim(),
    liveCoverageId: String(payload?.liveCoverageId || '').trim(),
    reviewNote:
      finalStatus === POST_STATUSES.REVIEW
        ? String(payload?.reviewNote || existingDoc?.reviewNote || '').trim()
        : existingDoc?.reviewNote || '',

    // حقول إظهار الكاتب للجمهور (الافتراضي دائماً: مؤسسة حجرية برس)
    ...authorPresentation,

    // بيانات التحديث الأخيرة
    lastEditedByUid: user.uid,
    lastEditedByName: staff?.displayName || user.displayName || '',
    updatedAt: serverTimestamp(),
  };

  if (finalStatus === POST_STATUSES.PUBLISHED && !existingDoc?.publishedAt) {
    commonFields.publishedAt = serverTimestamp();
    commonFields.publishedByUid = user.uid;
    commonFields.publishedByName = staff?.displayName || user.displayName || '';
  }

  if (finalStatus === POST_STATUSES.SCHEDULED) {
    commonFields.scheduledFor = scheduledAtTimestamp;
  } else if (existingDoc?.scheduledFor) {
    commonFields.scheduledFor = null;
  }

  if (finalStatus === POST_STATUSES.REVIEW) {
    commonFields.submittedForReviewAt = serverTimestamp();
  }

  let savedId = cleanPostId;

  if (existingDoc) {
    await updateDoc(doc(db, COLLECTIONS.POSTS, cleanPostId), commonFields);
  } else {
    const newRecord = {
      ...commonFields,
      authorUid: user.uid,
      authorEmail: staff?.email || user.email || '',
      authorName: staff?.displayName || user.displayName || '',
      authorRole: staff?.role || '',
      viewsCount: 0,
      createdAt: serverTimestamp(),
    };
    const createdRef = await addDoc(collection(db, COLLECTIONS.POSTS), newRecord);
    savedId = createdRef.id;
  }

  recordStudioAudit(existingDoc ? 'post_updated' : 'post_created', {
    postId: savedId,
    status: finalStatus,
    requestedStatus,
    downgradedToReview,
    isBreaking,
    authorVisibility: authorPresentation.authorVisibility,
    sectionId,
  });

  return {
    id: savedId,
    slug,
    status: finalStatus,
    downgradedToReview,
    publicAuthorName: authorPresentation.publicAuthorName,
    data: {
      ...commonFields,
      id: savedId,
      authorUid: existingDoc?.authorUid || user.uid,
    },
  };
}

/**
 * استعراض المنشورات مع احترام العزل الصامت (canViewAllPosts)
 * ووجود بديل ترتيب محلي في حال عدم نشر فهرس Firestore المركّب بعد.
 */
export async function listPosts({
  status = 'all',
  sectionId = 'all',
  mineOnly = false,
  maxItems = 50,
} = {}) {
  const state = getState();
  const currentUid = state.auth?.user?.uid || '';
  if (!currentUid) return [];

  const canSeeAll = canViewAllPosts(state);
  const enforceMine = mineOnly || !canSeeAll;
  const postsCol = collection(db, COLLECTIONS.POSTS);

  const constraints = [];
  if (enforceMine) {
    constraints.push(where('authorUid', '==', currentUid));
  }
  if (status && status !== 'all') {
    constraints.push(where('status', '==', status));
  }
  if (sectionId && sectionId !== 'all') {
    constraints.push(where('sectionId', '==', sectionId));
  }

  const safeLimit = Math.min(100, Math.max(1, Number(maxItems) || 50));

  try {
    const q = query(postsCol, ...constraints, orderBy('updatedAt', 'desc'), limit(safeLimit));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } catch (err) {
    // في حال غياب فهرس مركّب في Firebase Console، ننفّذ الاستعلام دون orderBy ثم نرتب محلياً
    const isIndexIssue =
      err?.code === 'failed-precondition' ||
      String(err?.message || '').toLowerCase().includes('index');

    if (!isIndexIssue) {
      throw err;
    }

    const fallbackQ = query(postsCol, ...constraints, limit(safeLimit));
    const snap = await getDocs(fallbackQ);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

    items.sort((a, b) => {
      const timeA = normalizeToDate(a.updatedAt || a.createdAt)?.getTime() || 0;
      const timeB = normalizeToDate(b.updatedAt || b.createdAt)?.getTime() || 0;
      return timeB - timeA;
    });

    return items;
  }
}

/**
 * تغيير حالة مادة (اعتماد من غرفة المراجعة، إعادة مع ملاحظة، أرشفة، أو نشر).
 */
export async function updatePostStatus(
  postId,
  nextStatus,
  { reviewNote = '', scheduledFor = null } = {}
) {
  const state = getState();
  const user = state.auth?.user;
  const staff = state.auth?.staff;
  if (!user?.uid) {
    throw new Error('يجب تسجيل الدخول لإتمام هذا الإجراء.');
  }

  const existing = await getPostById(postId);
  if (!existing) {
    throw new Error('المادة المطلوبة غير موجودة.');
  }

  const { finalStatus, downgradedToReview } = resolveAllowedTargetStatus(nextStatus, state);
  const canModerate = isAdmin(state) || hasPermission('canReview', state);
  const isOwner = existing.authorUid === user.uid;

  if (!isOwner && !canModerate) {
    throw new Error('لا تملك صلاحية تغيير حالة هذه المادة.');
  }

  const patch = {
    status: finalStatus,
    lastEditedByUid: user.uid,
    lastEditedByName: staff?.displayName || user.displayName || '',
    updatedAt: serverTimestamp(),
  };

  if (typeof reviewNote === 'string' && reviewNote.trim()) {
    patch.reviewNote = reviewNote.trim().slice(0, 600);
    patch.reviewedByUid = user.uid;
    patch.reviewedByName = staff?.displayName || user.displayName || '';
    patch.reviewedAt = serverTimestamp();
  }

  if (finalStatus === POST_STATUSES.PUBLISHED && !existing.publishedAt) {
    patch.publishedAt = serverTimestamp();
    patch.publishedByUid = user.uid;
    patch.publishedByName = staff?.displayName || user.displayName || '';
  }

  if (finalStatus === POST_STATUSES.SCHEDULED) {
    const schedDate = normalizeToDate(scheduledFor);
    if (!schedDate || schedDate.getTime() <= Date.now() + 60 * 1000) {
      throw new Error('يرجى تحديد موعد مستقبلي صالح للجدولة.');
    }
    patch.scheduledFor = Timestamp.fromDate(schedDate);
  }

  await updateDoc(doc(db, COLLECTIONS.POSTS, postId), patch);

  recordStudioAudit('post_status_changed', {
    postId,
    from: existing.status,
    to: finalStatus,
    downgradedToReview,
  });

  return { id: postId, status: finalStatus, downgradedToReview };
}

/**
 * حذف مادة من Firestore وفق صلاحيات الحذف.
 */
export async function deletePost(postId) {
  const state = getState();
  const user = state.auth?.user;
  if (!user?.uid) {
    throw new Error('يجب تسجيل الدخول لإتمام الحذف.');
  }

  const existing = await getPostById(postId);
  if (!existing) {
    throw new Error('المادة غير موجودة أو تم حذفها مسبقاً.');
  }

  const canDeleteAny = isAdmin(state) || hasPermission('canDeleteContent', state);
  const isOwnDraft =
    existing.authorUid === user.uid &&
    (existing.status === POST_STATUSES.DRAFT || existing.status === POST_STATUSES.REVIEW);

  if (!canDeleteAny && !isOwnDraft) {
    throw new Error('لا تملك صلاحية حذف هذه المادة.');
  }

  await deleteDoc(doc(db, COLLECTIONS.POSTS, postId));

  recordStudioAudit('post_deleted', {
    postId,
    title: existing.title || '',
    previousStatus: existing.status || '',
  });

  return { ok: true, id: postId };
}

// === END OF js/services/posts-service.js ===
