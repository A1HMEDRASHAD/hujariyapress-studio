// =============================================================================
// خدمة المنشورات وغرفة المراجعة التحريرية — استوديو حجرية برس
// حفظ ونشر وجدولة + مزامنة لحظية + عزل صامت + تثبيت وتمييز ومفضلة + إحصاءات
// جميع بيانات التصنيف والميدان (القسم، الفرع، المحافظة، المصدر، الوسوم) اختيارية بالكامل
// =============================================================================

import {
  AUTHOR_VISIBILITY,
  COLLECTIONS,
  DEFAULT_SECTIONS,
  ORG_INFO,
  POST_STATUSES,
  YEMEN_GOVERNORATES,
} from '../config/constants.js';
import * as fb from '../config/firebase-config.js';
import {
  canViewAllPosts,
  getState,
  hasPermission,
  isActiveStaff,
  isAdmin,
  isDeveloper,
  isForceReviewActive,
  updateSection,
} from '../core/state.js';
import { escapeAttr, escapeHtml, normalizeToDate } from '../core/ui.js';

const POSTS_COLLECTION = COLLECTIONS?.POSTS || 'posts';
const ARCHIVED_STATUS = POST_STATUSES?.ARCHIVED || 'archived';
const FAVORITE_POSTS_KEY_PREFIX = 'hp_favorite_posts_v1_';

// =============================================================================
// 1. أدوات النصوص، الوسوم، الروابط اللطيفة، وتحويل المتن إلى HTML آمن
// =============================================================================

export function normalizeTags(rawTags) {
  let list = [];
  if (Array.isArray(rawTags)) {
    list = rawTags;
  } else if (typeof rawTags === 'string') {
    list = rawTags.split(/[,،\n]+/);
  }

  const seen = new Set();
  const clean = [];

  for (const item of list) {
    const val = String(item || '')
      .replace(/^#+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 36);
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(val);
    if (clean.length >= 12) break;
  }

  return clean;
}

/**
 * تحويل رابط يوتيوب اختياري إلى رابطه القانوني، أو '' إن كان غير صالح.
 * يقبل watch/shorts/embed/live/v وyoutu.be، ولا يكسر الحفظ أبداً.
 */
export function normalizeYouTubeUrl(raw = '') {
  const text = String(raw || '').trim();
  if (!text) return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    return '';
  }
  if (!/^https?:$/i.test(url.protocol)) return '';
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const idPattern = /^[A-Za-z0-9_-]{6,20}$/;
  let id = '';
  let isShorts = false;
  if (host === 'youtu.be') {
    id = url.pathname.split('/').filter(Boolean)[0] || '';
  } else if (['youtube.com', 'm.youtube.com', 'youtube-nocookie.com'].includes(host)) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') {
      id = url.searchParams.get('v') || '';
    } else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) {
      id = parts[1] || '';
      isShorts = parts[0] === 'shorts';
    }
  } else {
    return '';
  }
  if (!idPattern.test(id)) return '';
  return isShorts
    ? `https://www.youtube.com/shorts/${id}`
    : `https://www.youtube.com/watch?v=${id}`;
}

export function buildArabicSlug(title = '', fallbackId = '') {
  const base = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[^\u0600-\u06FFa-z0-9\s-]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72);

  if (base) return base;
  return `news-${String(fallbackId || Date.now().toString(36)).slice(0, 12)}`;
}

export function stripMarkdownToPlainText(markdown = '') {
  return String(markdown || '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/^---+$/gm, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildPostExcerpt(lead = '', body = '', maxChars = 220) {
  const cleanLead = stripMarkdownToPlainText(lead);
  if (cleanLead) return cleanLead.slice(0, maxChars);

  const plainBody = stripMarkdownToPlainText(body);
  if (!plainBody) return '';
  if (plainBody.length <= maxChars) return plainBody;
  return `${plainBody.slice(0, maxChars).replace(/\s+\S*$/, '')}...`;
}

export function calculateReadingStats(title = '', lead = '', body = '') {
  const combined = [
    stripMarkdownToPlainText(title),
    stripMarkdownToPlainText(lead),
    stripMarkdownToPlainText(body),
  ]
    .filter(Boolean)
    .join(' ');

  const words = combined ? combined.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 180));

  return {
    wordCount,
    charCount: combined.length,
    readingMinutes,
  };
}

function renderInlineSafe(rawLine = '') {
  let out = escapeHtml(rawLine);

  // الروابط الآمنة [النص](https://...)
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_m, label, url) => {
    const safeUrl = escapeAttr(url.replace(/&amp;/g, '&'));
    return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // النص الغامق **نص**
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return out;
}

/**
 * تحويل نص المنشور المخزّن إلى HTML آمن بالكامل ضد XSS وجاهز للمعاينة والموقع العام.
 */
export function renderBodyToSafeHtml(markdownText = '') {
  const raw = String(markdownText || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return '';

  const lines = raw.split('\n');
  const htmlParts = [];
  let listTag = '';

  const closeListIfOpen = () => {
    if (listTag) {
      htmlParts.push(`</${listTag}>`);
      listTag = '';
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeListIfOpen();
      continue;
    }

    // فاصل أفقي
    if (/^-{3,}$/.test(line)) {
      closeListIfOpen();
      htmlParts.push('<hr>');
      continue;
    }

    // صورة مستقلة ![وصف](https://...)
    const imgMatch = line.match(/^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/i);
    if (imgMatch) {
      closeListIfOpen();
      const cap = imgMatch[1].trim();
      const url = imgMatch[2].trim();
      htmlParts.push(
        `<figure class="nb-inline-figure"><img src="${escapeAttr(url)}" alt="${escapeAttr(
          cap || 'صورة توضيحية'
        )}" loading="lazy">${cap ? `<figcaption>${escapeHtml(cap)}</figcaption>` : ''}</figure>`
      );
      continue;
    }

    // عناوين فرعية
    if (line.startsWith('### ')) {
      closeListIfOpen();
      htmlParts.push(`<h3>${renderInlineSafe(line.slice(4))}</h3>`);
      continue;
    }
    if (line.startsWith('## ')) {
      closeListIfOpen();
      htmlParts.push(`<h2>${renderInlineSafe(line.slice(3))}</h2>`);
      continue;
    }

    // اقتباس صحفي
    if (line.startsWith('> ')) {
      closeListIfOpen();
      htmlParts.push(`<blockquote>${renderInlineSafe(line.slice(2))}</blockquote>`);
      continue;
    }

    // قائمة نقطية
    if (line.startsWith('- ') || line.startsWith('* ')) {
      if (listTag !== 'ul') {
        closeListIfOpen();
        htmlParts.push('<ul>');
        listTag = 'ul';
      }
      htmlParts.push(`<li>${renderInlineSafe(line.slice(2))}</li>`);
      continue;
    }

    // قائمة مرقّمة
    const olMatch = line.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listTag !== 'ol') {
        closeListIfOpen();
        htmlParts.push('<ol>');
        listTag = 'ol';
      }
      htmlParts.push(`<li>${renderInlineSafe(olMatch[1])}</li>`);
      continue;
    }

    closeListIfOpen();
    htmlParts.push(`<p>${renderInlineSafe(line)}</p>`);
  }

  closeListIfOpen();
  return htmlParts.join('\n');
}

// =============================================================================
// 2. مصفوفة الصلاحيات والحوكمة التحريرية (النشر، المراجعة، التثبيت، العزل الصامت)
// =============================================================================

export function canCurrentUserPublishDirectly(state = getState()) {
  if (!isActiveStaff(state)) return false;
  if (isForceReviewActive(state)) return false;
  if (isAdmin(state) || isDeveloper(state)) return true;

  return (
    hasPermission('canPublishDirect', state) ||
    hasPermission('canPublishDirectly', state) ||
    hasPermission('canPublish', state)
  );
}

export function canCurrentUserReviewPosts(state = getState()) {
  if (!isActiveStaff(state)) return false;
  return isAdmin(state) || isDeveloper(state) || hasPermission('canReview', state);
}

export function canCurrentUserToggleBreaking(state = getState()) {
  if (!isActiveStaff(state)) return false;
  return isAdmin(state) || isDeveloper(state) || hasPermission('canManageBreaking', state);
}

export function canCurrentUserPinOrFeature(state = getState()) {
  if (!isActiveStaff(state)) return false;
  return isAdmin(state) || isDeveloper(state) || hasPermission('canReview', state);
}

export function canCurrentUserEditPost(post, state = getState()) {
  if (!post || !isActiveStaff(state)) return false;
  if (
    canCurrentUserReviewPosts(state) ||
    hasPermission('canEditOthersPosts', state)
  ) {
    return true;
  }

  const uid = state.auth?.user?.uid || state.auth?.staff?.uid || '';
  if (!uid || post.authorUid !== uid) return false;

  if (post.status !== POST_STATUSES.PUBLISHED) return true;
  return canCurrentUserPublishDirectly(state);
}

export function canCurrentUserDeletePost(post, state = getState()) {
  if (!post || !isActiveStaff(state)) return false;
  if (
    isAdmin(state) ||
    isDeveloper(state) ||
    hasPermission('canDeleteContent', state) ||
    hasPermission('canDeletePosts', state)
  ) {
    return true;
  }

  const uid = state.auth?.user?.uid || state.auth?.staff?.uid || '';
  return Boolean(uid && post.authorUid === uid && post.status === POST_STATUSES.DRAFT);
}

// =============================================================================
// 2B. المفضلة الشخصية للمنشورات (محلية لكل عضو كادر لسرعة الوصول)
// =============================================================================

function getFavoriteStorageKey(state = getState()) {
  const uid = String(state.auth?.user?.uid || state.auth?.staff?.uid || 'anon').replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );
  return `${FAVORITE_POSTS_KEY_PREFIX}${uid}`;
}

export function getFavoritePostIds(state = getState()) {
  try {
    const raw = window.localStorage.getItem(getFavoriteStorageKey(state));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((id) => String(id)) : [];
  } catch {
    return [];
  }
}

export function toggleFavoritePost(postId, state = getState()) {
  const id = String(postId || '').trim();
  if (!id) return false;

  const set = new Set(getFavoritePostIds(state));
  let isNowFav = false;
  if (set.has(id)) {
    set.delete(id);
    isNowFav = false;
  } else {
    set.add(id);
    isNowFav = true;
  }

  try {
    window.localStorage.setItem(
      getFavoriteStorageKey(state),
      JSON.stringify(Array.from(set))
    );
  } catch {
    // تجاهل قيود التخزين المحلي
  }

  return isNowFav;
}

function resolveSectionName(sectionId, state = getState()) {
  const cleanId = String(sectionId || '').trim();
  if (!cleanId) return 'عام';
  const sections =
    Array.isArray(state.settings?.sections) && state.settings.sections.length > 0
      ? state.settings.sections
      : DEFAULT_SECTIONS;
  const found = sections.find((s) => s.id === cleanId);
  return found ? found.name : cleanId;
}

function resolveGovernorateName(governorateId) {
  const cleanId = String(governorateId || '').trim();
  if (!cleanId) return '';
  const found = YEMEN_GOVERNORATES.find((g) => g.id === cleanId);
  return found ? found.name : cleanId;
}

/**
 * تطبيع وثيقة منشور قادمة من Firestore لضمان حقول متسقة (مع مرونة كاملة للحقول الاختيارية).
 */
export function normalizePostRecord(id, raw = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const createdAt = normalizeToDate(data.createdAt);
  const updatedAt = normalizeToDate(data.updatedAt) || createdAt;
  const publishedAt = normalizeToDate(data.publishedAt);
  const scheduledFor = normalizeToDate(data.scheduledFor);
  const reviewedAt = normalizeToDate(data.reviewedAt);

  const authorVisibility =
    data.authorVisibility === AUTHOR_VISIBILITY.PERSONAL
      ? AUTHOR_VISIBILITY.PERSONAL
      : AUTHOR_VISIBILITY.INSTITUTION;

  const publicAuthorName =
    String(data.publicAuthorName || '').trim() ||
    (authorVisibility === AUTHOR_VISIBILITY.PERSONAL
      ? String(data.authorName || ORG_INFO.defaultAuthorName)
      : ORG_INFO.defaultAuthorName);

  const status = String(data.status || POST_STATUSES.DRAFT);
  const reviewDecision = String(data.reviewDecision || '');
  const isReturnedForRevision =
    status === POST_STATUSES.DRAFT && reviewDecision === 'returned';

  const statsFallback =
    Number(data.wordCount) > 0
      ? {
          wordCount: Number(data.wordCount),
          readingMinutes: Math.max(1, Number(data.readingMinutes) || 1),
        }
      : calculateReadingStats(data.title, data.lead, data.body);

  const sectionId = String(data.sectionId || '').trim();
  const governorateId = String(data.governorateId || '').trim();

  return {
    id: String(id || data.id || ''),
    title: String(data.title || '').trim(),
    slug: String(data.slug || ''),
    lead: String(data.lead || '').trim(),
    excerpt: String(data.excerpt || buildPostExcerpt(data.lead, data.body)).trim(),
    body: String(data.body || ''),
    bodyHtml: String(data.bodyHtml || ''),
    sectionId,
    sectionName: String(data.sectionName || resolveSectionName(sectionId)).trim() || 'عام',
    subcategory: String(data.subcategory || '').trim(),
    governorateId,
    governorateName: String(data.governorateName || resolveGovernorateName(governorateId)).trim(),
    sourceLabel: String(data.sourceLabel || '').trim(),
    tags: normalizeTags(data.tags),
    coverImageUrl: String(data.coverImageUrl || '').trim(),
    coverImageKey: String(data.coverImageKey || '').trim(),
    coverImageSha256: String(data.coverImageSha256 || '').trim(),
    coverImageCaption: String(data.coverImageCaption || '').trim(),
    youtubeUrl: normalizeYouTubeUrl(data.youtubeUrl),
    authorUid: String(data.authorUid || ''),
    authorName: String(data.authorName || ORG_INFO.defaultAuthorName),
    authorRole: String(data.authorRole || ''),
    authorVisibility,
    publicAuthorName,
    status,
    isBreaking: Boolean(data.isBreaking),
    isPinned: Boolean(data.isPinned),
    isFeatured: Boolean(data.isFeatured),
    isSponsored: Boolean(data.isSponsored),
    sponsorName: String(data.sponsorName || '').trim(),
    reviewNote: String(data.reviewNote || '').trim(),
    reviewDecision,
    isReturnedForRevision,
    reviewedByUid: String(data.reviewedByUid || ''),
    reviewedByName: String(data.reviewedByName || '').trim(),
    reviewedAt,
    scheduledFor,
    publishedAt,
    createdAt,
    updatedAt,
    updatedAtMs: updatedAt ? updatedAt.getTime() : 0,
    dossierId: String(data.dossierId || ''),
    liveCoverageId: String(data.liveCoverageId || ''),
    wordCount: statsFallback.wordCount,
    readingMinutes: statsFallback.readingMinutes,
    viewsCount: Math.max(0, Number(data.viewsCount ?? data.views) || 0),
    sharesCount: Math.max(0, Number(data.sharesCount ?? data.shares) || 0),
  };
}

// =============================================================================
// 3. القراءة الفردية والحفظ والنشر (القسم والفرع والمحافظة والمصدر كلها اختيارية)
// =============================================================================

export async function getPostById(postId) {
  const id = String(postId || '').trim();
  if (!id) return null;

  const snap = await fb.getDoc(fb.doc(fb.db, POSTS_COLLECTION, id));
  if (!snap.exists()) return null;
  return normalizePostRecord(snap.id, snap.data());
}

/**
 * حفظ أو تحديث منشور مع تطبيق كامل قواعد الحوكمة وإبقاء كافة حقول التصنيف اختيارية.
 */
export async function savePost(
  input = {},
  { postId = '', requestedStatus = POST_STATUSES.DRAFT } = {}
) {
  const state = getState();
  if (!isActiveStaff(state)) {
    throw new Error('لا تملك جلسة كادر نشطة لحفظ المنشور.');
  }

  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  const currentUid = user.uid || staff.uid || '';
  const currentName = staff.displayName || user.displayName || ORG_INFO.defaultAuthorName;

  const title = String(input.title || '').trim();
  const lead = String(input.lead || '').trim();
  const body = String(input.body || '').trim();
  const coverImageUrl = String(input.coverImageUrl || '').trim();
  const isDraft = requestedStatus === POST_STATUSES.DRAFT;

  if (isDraft) {
    if (!title && !body && !coverImageUrl) {
      throw new Error('اكتب عنواناً أو سطراً أو أضف صورة قبل حفظ المسودة.');
    }
  } else {
    if (title.length < 3) {
      throw new Error('العنوان الصحفي قصير جداً؛ اكتب عنواناً واضحاً أولاً.');
    }
    if (!coverImageUrl && stripMarkdownToPlainText(body).length < 10) {
      throw new Error('أكمل تفاصيل المتن أو اعتمد صورة للخبر قبل النشر أو الإرسال.');
    }
  }

  const canPublishDirect = canCurrentUserPublishDirectly(state);
  let finalStatus = requestedStatus;
  let downgradedToReview = false;

  if (
    (finalStatus === POST_STATUSES.PUBLISHED || finalStatus === POST_STATUSES.SCHEDULED) &&
    !canPublishDirect
  ) {
    finalStatus = POST_STATUSES.REVIEW;
    downgradedToReview = true;
  }

  const scheduledDate = input.scheduledFor ? normalizeToDate(input.scheduledFor) : null;
  if (finalStatus === POST_STATUSES.SCHEDULED) {
    if (!scheduledDate || scheduledDate.getTime() <= Date.now()) {
      throw new Error('اختر موعداً مستقبلياً صالحاً عبر التقويم الذكي لجدولة النشر.');
    }
  }

  const authorVisibility =
    input.authorVisibility === AUTHOR_VISIBILITY.PERSONAL
      ? AUTHOR_VISIBILITY.PERSONAL
      : AUTHOR_VISIBILITY.INSTITUTION;

  let existingPost = null;
  const cleanPostId = String(postId || '').trim();
  if (cleanPostId) {
    existingPost = await getPostById(cleanPostId);
    if (existingPost && !canCurrentUserEditPost(existingPost, state)) {
      throw new Error('لا تملك صلاحية تعديل هذه المادة.');
    }
  }

  const authorUid = existingPost?.authorUid || currentUid;
  const authorName = existingPost?.authorName || currentName;
  const authorRole = existingPost?.authorRole || staff.role || '';
  const publicAuthorName =
    authorVisibility === AUTHOR_VISIBILITY.PERSONAL
      ? authorName
      : ORG_INFO.defaultAuthorName;

  const canBreaking = canCurrentUserToggleBreaking(state);
  const isBreaking = canBreaking ? Boolean(input.isBreaking) : Boolean(existingPost?.isBreaking);

  // جميع حقول التصنيف والميدان اختيارية بالكامل — لا يُفرض قسم ولا محافظة
  const sectionId = String(input.sectionId || '').trim();
  const governorateId = String(input.governorateId || '').trim();
  const stats = calculateReadingStats(title, lead, body);

  const shouldKeepExistingSlug = Boolean(
    existingPost?.slug &&
      existingPost.status !== POST_STATUSES.DRAFT &&
      !existingPost.slug.startsWith('news-')
  );
  const slug = shouldKeepExistingSlug
    ? existingPost.slug
    : buildArabicSlug(title, cleanPostId);

  const payload = {
    title,
    slug,
    lead,
    excerpt: buildPostExcerpt(lead, body),
    body,
    bodyHtml: renderBodyToSafeHtml(body),
    sectionId,
    sectionName: resolveSectionName(sectionId, state),
    subcategory: String(input.subcategory || '').trim(),
    governorateId,
    governorateName: resolveGovernorateName(governorateId),
    sourceLabel: String(input.sourceLabel || '').trim(),
    tags: normalizeTags(input.tags),
    coverImageUrl,
    coverImageKey: String(input.coverImageKey || '').trim(),
    coverImageSha256: String(input.coverImageSha256 || '').trim(),
    coverImageCaption: String(input.coverImageCaption || '').trim(),
    youtubeUrl: normalizeYouTubeUrl(input.youtubeUrl),
    authorUid,
    authorName,
    authorRole,
    authorVisibility,
    publicAuthorName,
    status: finalStatus,
    isBreaking,
    isPinned: Boolean(existingPost?.isPinned),
    isFeatured: Boolean(existingPost?.isFeatured),
    isSponsored: Boolean(existingPost?.isSponsored),
    sponsorName: existingPost?.sponsorName || '',
    reviewNote: String(input.reviewNote || '').trim(),
    scheduledFor: finalStatus === POST_STATUSES.SCHEDULED ? scheduledDate : null,
    dossierId: String(input.dossierId || '').trim(),
    liveCoverageId: String(input.liveCoverageId || '').trim(),
    wordCount: stats.wordCount,
    readingMinutes: stats.readingMinutes,
    updatedByUid: currentUid,
    updatedByName: currentName,
    updatedAt: fb.serverTimestamp(),
  };

  if (finalStatus === POST_STATUSES.REVIEW) {
    payload.reviewDecision = 'pending';
  } else if (finalStatus === POST_STATUSES.PUBLISHED) {
    payload.reviewDecision = 'approved';
    if (!existingPost?.publishedAt) {
      payload.publishedAt = fb.serverTimestamp();
    }
  }

  if (cleanPostId && existingPost) {
    await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, cleanPostId), payload);
    return {
      id: cleanPostId,
      status: finalStatus,
      publicAuthorName,
      downgradedToReview,
      slug,
    };
  }

  payload.viewsCount = 0;
  payload.sharesCount = 0;
  payload.createdAt = fb.serverTimestamp();
  const createdRef = await fb.addDoc(fb.collection(fb.db, POSTS_COLLECTION), payload);
  return {
    id: createdRef.id,
    status: finalStatus,
    publicAuthorName,
    downgradedToReview,
    slug,
  };
}

// =============================================================================
// 4. الاشتراك اللحظي في قائمة المنشورات مع العزل الصامت وترتيب المثبّت أولاً
// =============================================================================

function filterAndSortPostsForCurrentUser(docs, state = getState()) {
  const canReview = canCurrentUserReviewPosts(state);
  const allowAll = canViewAllPosts(state) || canReview;
  const currentUid = state.auth?.user?.uid || state.auth?.staff?.uid || '';

  const list = [];
  for (const d of docs) {
    const post = normalizePostRecord(d.id, d.data());
    if (!allowAll && post.authorUid !== currentUid) {
      continue;
    }
    list.push(post);
  }

  list.sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.updatedAtMs - a.updatedAtMs;
  });

  if (canReview) {
    const pendingCount = list.filter((p) => p.status === POST_STATUSES.REVIEW).length;
    if (getState().ui?.pendingReviewCount !== pendingCount) {
      updateSection('ui', { pendingReviewCount: pendingCount });
    }
  }

  return list;
}

export function subscribeStudioPosts({ onData, onError, maxItems = 150 } = {}) {
  const state = getState();
  const allowAll = canViewAllPosts(state) || canCurrentUserReviewPosts(state);
  const currentUid = state.auth?.user?.uid || state.auth?.staff?.uid || '';
  const colRef = fb.collection(fb.db, POSTS_COLLECTION);

  let activeUnsub = null;
  let closed = false;

  const attachListener = (q, allowFallback) => {
    if (closed) return;
    activeUnsub = fb.onSnapshot(
      q,
      (snap) => {
        if (closed) return;
        const normalized = filterAndSortPostsForCurrentUser(snap.docs, getState());
        if (typeof onData === 'function') onData(normalized);
      },
      (err) => {
        if (closed) return;
        if (allowFallback) {
          const fallbackQ =
            !allowAll && typeof fb.where === 'function' && currentUid
              ? fb.query(colRef, fb.where('authorUid', '==', currentUid), fb.limit(maxItems))
              : fb.query(colRef, fb.limit(maxItems));
          attachListener(fallbackQ, false);
          return;
        }
        if (typeof onError === 'function') onError(err);
      }
    );
  };

  let primaryQuery;
  if (!allowAll && typeof fb.where === 'function' && currentUid) {
    primaryQuery = fb.query(
      colRef,
      fb.where('authorUid', '==', currentUid),
      fb.orderBy('updatedAt', 'desc'),
      fb.limit(maxItems)
    );
  } else {
    primaryQuery = fb.query(colRef, fb.orderBy('updatedAt', 'desc'), fb.limit(maxItems));
  }

  attachListener(primaryQuery, true);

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

export async function listStudioPosts({ maxItems = 150 } = {}) {
  const state = getState();
  const allowAll = canViewAllPosts(state) || canCurrentUserReviewPosts(state);
  const currentUid = state.auth?.user?.uid || state.auth?.staff?.uid || '';
  const colRef = fb.collection(fb.db, POSTS_COLLECTION);

  let snap;
  try {
    const q =
      !allowAll && typeof fb.where === 'function' && currentUid
        ? fb.query(
            colRef,
            fb.where('authorUid', '==', currentUid),
            fb.orderBy('updatedAt', 'desc'),
            fb.limit(maxItems)
          )
        : fb.query(colRef, fb.orderBy('updatedAt', 'desc'), fb.limit(maxItems));
    snap = await fb.getDocs(q);
  } catch {
    const fallbackQ =
      !allowAll && typeof fb.where === 'function' && currentUid
        ? fb.query(colRef, fb.where('authorUid', '==', currentUid), fb.limit(maxItems))
        : fb.query(colRef, fb.limit(maxItems));
    snap = await fb.getDocs(fallbackQ);
  }

  return filterAndSortPostsForCurrentUser(snap.docs, state);
}

// =============================================================================
// 5. قرارات غرفة المراجعة والتثبيت والتمييز والإجراءات السريعة
// =============================================================================

function getActorInfo() {
  const state = getState();
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  return {
    uid: user.uid || staff.uid || '',
    name: staff.displayName || user.displayName || ORG_INFO.defaultAuthorName,
  };
}

export async function approveAndPublishPost(postId, { note = '' } = {}) {
  if (!canCurrentUserReviewPosts()) {
    throw new Error('لا تملك صلاحية اعتماد ونشر المواد من غرفة المراجعة.');
  }
  const id = String(postId || '').trim();
  if (!id) throw new Error('معرّف المادة غير صالح.');

  const actor = getActorInfo();
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, id), {
    status: POST_STATUSES.PUBLISHED,
    reviewDecision: 'approved',
    reviewNote: String(note || '').trim(),
    reviewedByUid: actor.uid,
    reviewedByName: actor.name,
    reviewedAt: fb.serverTimestamp(),
    publishedAt: fb.serverTimestamp(),
    scheduledFor: null,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  return { ok: true, id, status: POST_STATUSES.PUBLISHED };
}

export async function approveAndSchedulePost(postId, scheduledDate, { note = '' } = {}) {
  const state = getState();
  if (!canCurrentUserReviewPosts(state) && !canCurrentUserPublishDirectly(state)) {
    throw new Error('لا تملك صلاحية جدولة النشر لهذه المادة.');
  }
  const id = String(postId || '').trim();
  const dateObj = normalizeToDate(scheduledDate);
  if (!id || !dateObj || dateObj.getTime() <= Date.now()) {
    throw new Error('اختر موعداً مستقبلياً صالحاً للجدولة.');
  }

  const actor = getActorInfo();
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, id), {
    status: POST_STATUSES.SCHEDULED,
    scheduledFor: dateObj,
    reviewDecision: 'approved',
    reviewNote: String(note || '').trim(),
    reviewedByUid: actor.uid,
    reviewedByName: actor.name,
    reviewedAt: fb.serverTimestamp(),
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  return { ok: true, id, status: POST_STATUSES.SCHEDULED, scheduledFor: dateObj };
}

export async function returnPostForRevision(postId, note = '') {
  if (!canCurrentUserReviewPosts()) {
    throw new Error('لا تملك صلاحية إعادة المواد للمراجعة.');
  }
  const id = String(postId || '').trim();
  const cleanNote = String(note || '').trim();
  if (!id) throw new Error('معرّف المادة غير صالح.');
  if (cleanNote.length < 3) {
    throw new Error('اكتب ملاحظة تحريرية واضحة توضّح المطلوب تعديله للمحرر.');
  }

  const actor = getActorInfo();
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, id), {
    status: POST_STATUSES.DRAFT,
    reviewDecision: 'returned',
    reviewNote: cleanNote,
    reviewedByUid: actor.uid,
    reviewedByName: actor.name,
    reviewedAt: fb.serverTimestamp(),
    scheduledFor: null,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  return { ok: true, id, status: POST_STATUSES.DRAFT, reviewDecision: 'returned' };
}

export async function togglePostBreaking(postId, nextBreaking) {
  if (!canCurrentUserToggleBreaking()) {
    throw new Error('لا تملك صلاحية إدارة الأخبار العاجلة.');
  }
  const id = String(postId || '').trim();
  if (!id) throw new Error('معرّف المادة غير صالح.');

  const actor = getActorInfo();
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, id), {
    isBreaking: Boolean(nextBreaking),
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  return { ok: true, id, isBreaking: Boolean(nextBreaking) };
}

export async function togglePostPinned(postId, nextPinned) {
  if (!canCurrentUserPinOrFeature()) {
    throw new Error('لا تملك صلاحية تثبيت المنشورات.');
  }
  const id = String(postId || '').trim();
  if (!id) throw new Error('معرّف المادة غير صالح.');

  const actor = getActorInfo();
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, id), {
    isPinned: Boolean(nextPinned),
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  return { ok: true, id, isPinned: Boolean(nextPinned) };
}

export async function togglePostFeatured(postId, nextFeatured) {
  if (!canCurrentUserPinOrFeature()) {
    throw new Error('لا تملك صلاحية تمييز المنشورات.');
  }
  const id = String(postId || '').trim();
  if (!id) throw new Error('معرّف المادة غير صالح.');

  const actor = getActorInfo();
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, id), {
    isFeatured: Boolean(nextFeatured),
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  return { ok: true, id, isFeatured: Boolean(nextFeatured) };
}

export async function archivePost(postId) {
  if (!canCurrentUserReviewPosts()) {
    throw new Error('لا تملك صلاحية أرشفة المنشورات.');
  }
  const id = String(postId || '').trim();
  if (!id) throw new Error('معرّف المادة غير صالح.');

  const actor = getActorInfo();
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, id), {
    status: ARCHIVED_STATUS,
    isBreaking: false,
    isPinned: false,
    scheduledFor: null,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  return { ok: true, id, status: ARCHIVED_STATUS };
}

export async function restorePostToDraft(postId) {
  const id = String(postId || '').trim();
  if (!id) throw new Error('معرّف المادة غير صالح.');

  const actor = getActorInfo();
  await fb.updateDoc(fb.doc(fb.db, POSTS_COLLECTION, id), {
    status: POST_STATUSES.DRAFT,
    scheduledFor: null,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedAt: fb.serverTimestamp(),
  });

  return { ok: true, id, status: POST_STATUSES.DRAFT };
}

export async function deletePostById(postId, postRecord = null) {
  const id = String(postId || '').trim();
  if (!id) throw new Error('معرّف المادة غير صالح.');

  const target = postRecord || (await getPostById(id));
  if (target && !canCurrentUserDeletePost(target)) {
    throw new Error('لا تملك صلاحية حذف هذه المادة.');
  }

  await fb.deleteDoc(fb.doc(fb.db, POSTS_COLLECTION, id));
  return { ok: true, id };
}

// === END OF js/services/posts-service.js ===
