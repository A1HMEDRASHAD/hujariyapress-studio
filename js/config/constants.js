// =============================================================================
// الثوابت المرجعية وعقود البيانات الموحّدة — استوديو حجرية برس (Hujariya Press)
// متطابقة تماماً مع firestore.rules و database.rules.json والجسر السحابي
// =============================================================================

export const STUDIO_VERSION = '1.0.0-phase0';
export const FIREBASE_SDK_VERSION = '10.12.2';

// -----------------------------------------------------------------------------
// 1. الهوية المؤسسية والبيانات الرسمية
// -----------------------------------------------------------------------------
export const ORG_INFO = Object.freeze({
  parentOrg: 'مؤسسة RAWI-YE.COM الإعلامية الرقمية',
  platformName: 'حجرية برس',
  platformNameEn: 'Hujariya Press',
  studioName: 'استوديو حجرية برس',
  publicOrigin: 'https://hujariyapress.rawi-ye.com',
  officialEmail: 'contact@rawi-ye.com',
  rootAdminEmail: 'rawialshamal@gmail.com',
  accreditation: 'معتمدة لدى الدائرة الإعلامية بمحافظة تعز',
  location: 'الجمهورية اليمنية — تعز / الحجرية',
  defaultAuthorName: 'حجرية برس',
});

// -----------------------------------------------------------------------------
// 2. إعدادات الجسر السحابي ومخزن Cloudflare R2
// -----------------------------------------------------------------------------
export const BRIDGE_CONFIG = Object.freeze({
  baseUrl: 'https://hujariyapress-bridge.a1hmedrashad.workers.dev',
  r2PublicUrl: 'https://pub-2dcfd502148d4e73970c604e181b194e.r2.dev',
  maxUploadBytes: 15 * 1024 * 1024, // 15 ميجابايت
  requestTimeoutMs: 25000,
  uploadTimeoutMs: 60000,
  // يُجلب المفتاح العام ديناميكياً من الجسر عبر /api/push/vapid-public-key بعد توليده
  fallbackVapidPublicKey: '',
});

// -----------------------------------------------------------------------------
// 3. مسارات قواعد البيانات (Firestore & RTDB) المتطابقة مع القواعد الأمنية
// -----------------------------------------------------------------------------
export const COLLECTIONS = Object.freeze({
  STAFF: 'staff',
  PUBLIC_WRITERS: 'public_writers',
  POSTS: 'posts',
  DOSSIERS: 'dossiers',
  LIVE_COVERAGES: 'live_coverages',
  MEDIA_INDEX: 'media_index',
  DESIGN_TEMPLATES: 'design_templates',
  ANNOUNCEMENTS: 'announcements',
  SUPPORT_TICKETS: 'support_tickets',
  STUDIO_AUDIT: 'studio_audit',
  SYSTEM_SETTINGS: 'system_settings',
  ANALYTICS_DAILY: 'analytics_daily',
});

export const SYSTEM_SETTING_DOCS = Object.freeze({
  DOMAINS: 'domains',
  BRANDING: 'branding',
  SECTIONS: 'sections',
  FONTS: 'fonts',
  PUBLIC_SITE: 'public_site',
  ADS: 'ads',
  EMERGENCY: 'emergency',
  MARKETS: 'markets',
});

export const RTDB_PATHS = Object.freeze({
  SYSTEM_FLAGS: 'system_flags',
  EMERGENCY_PING: 'emergency_ping',
  STAFF_DIRECTORY: 'staff_directory',
  CHAT_ID_LOOKUP: 'chat_id_lookup',
  PRESENCE: 'presence',
  THREADS: 'threads',
  USER_THREADS: 'user_threads',
  TYPING: 'typing',
});

// -----------------------------------------------------------------------------
// 4. الأدوار الوظيفية الأربعة وحالات العضوية
// -----------------------------------------------------------------------------
export const ROLES = Object.freeze({
  DEVELOPER: 'developer',
  MANAGING_EDITOR: 'managing_editor',
  EDITOR: 'editor',
  CORRESPONDENT: 'correspondent',
});

export const ROLE_META = Object.freeze({
  developer: {
    id: 'developer',
    label: 'مطور المنصة',
    shortLabel: 'مطور',
    rank: 4,
    badgeClass: 'hp-badge-crimson',
    icon: 'shield-check',
  },
  managing_editor: {
    id: 'managing_editor',
    label: 'مدير تحرير',
    shortLabel: 'مدير تحرير',
    rank: 3,
    badgeClass: 'hp-badge-info',
    icon: 'briefcase',
  },
  editor: {
    id: 'editor',
    label: 'محرر صحفي',
    shortLabel: 'محرر',
    rank: 2,
    badgeClass: 'hp-badge-success',
    icon: 'pen-tool',
  },
  correspondent: {
    id: 'correspondent',
    label: 'مراسل ميداني',
    shortLabel: 'مراسل',
    rank: 1,
    badgeClass: 'hp-badge-warning',
    icon: 'radio',
  },
});

export const STAFF_STATUSES = Object.freeze({
  ACTIVE: 'active',
  FROZEN: 'frozen',
});

// -----------------------------------------------------------------------------
// 5. مصفوفة الصلاحيات الفردية الـ 14 (متطابقة حرفياً مع firestore.rules)
// -----------------------------------------------------------------------------
export const PERMISSIONS_CATALOG = Object.freeze([
  {
    key: 'canPublishDirect',
    label: 'النشر المباشر',
    description: 'نشر وجدولة المواد مباشرة دون المرور بغرفة المراجعة (ما لم يُفعّل وضع المراجعة الإلزامية).',
    group: 'editorial',
    icon: 'send',
  },
  {
    key: 'canManageBreaking',
    label: 'إدارة العاجل',
    description: 'وسم الأخبار كعاجل وإدارة شريط الأخبار العاجلة وحالات الطوارئ.',
    group: 'editorial',
    icon: 'zap',
  },
  {
    key: 'canSendPublicPush',
    label: 'بث إشعارات الزوار',
    description: 'إرسال إشعارات Web Push خارجية إلى هواتف القراء والجمهور.',
    group: 'editorial',
    icon: 'bell-ring',
  },
  {
    key: 'canReview',
    label: 'غرفة المراجعة',
    description: 'مراجعة مواد المراسلين والمحررين واعتمادها للنشر أو إعادتها مع ملاحظات.',
    group: 'editorial',
    icon: 'clipboard-check',
  },
  {
    key: 'canViewAllPosts',
    label: 'كسر العزل الصامت',
    description: 'الاطلاع على منشورات ومسودات بقية أعضاء غرفة الأخبار بدلاً من منشوراته فقط.',
    group: 'editorial',
    icon: 'eye',
  },
  {
    key: 'canEditOthersPosts',
    label: 'تعديل منشورات الآخرين',
    description: 'تحرير وتنقيح المواد التي كتبها صحفيون آخرون في غرفة الأخبار.',
    group: 'editorial',
    icon: 'file-edit',
  },
  {
    key: 'canDeleteContent',
    label: 'حذف المنشورات والوسائط',
    description: 'الحذف النهائي للمنشورات وملفات الوسائط المرتبطة بها في مخزن R2.',
    group: 'editorial',
    icon: 'trash-2',
  },
  {
    key: 'canManageLive',
    label: 'التغطيات الحية',
    description: 'إنشاء وإدارة التغطيات المباشرة دقيقة بدقيقة وتثبيت التحديثات.',
    group: 'operations',
    icon: 'radio-tower',
  },
  {
    key: 'canManageDossiers',
    label: 'حوكمة القضايا',
    description: 'إنشاء ملفات القضايا الحية وإدارة فرق التحقيق والأدلة والأقفال.',
    group: 'operations',
    icon: 'folder-lock',
  },
  {
    key: 'canManageSections',
    label: 'إدارة الأقسام',
    description: 'إضافة وتعديل الأقسام الرئيسية والتصنيفات الفرعية وقائمة المصادر.',
    group: 'operations',
    icon: 'layers',
  },
  {
    key: 'canManageAds',
    label: 'الإعلانات الممولة',
    description: 'وسم المواد برعاية وإدارة المساحات الإعلانية في الموقع العام.',
    group: 'operations',
    icon: 'megaphone',
  },
  {
    key: 'canUseSecretChat',
    label: 'المراسلات السرية',
    description: 'الوصول إلى قناة المراسلات السرية المؤمنة عبر المعرّف السري (مغلقة افتراضياً).',
    group: 'governance',
    icon: 'lock',
  },
  {
    key: 'canViewAnalytics',
    label: 'الإحصائيات والتقارير',
    description: 'استعراض مؤشرات الأداء وتصدير تقارير غرفة الأخبار بصيغة PDF.',
    group: 'governance',
    icon: 'bar-chart-3',
  },
  {
    key: 'canDelegatePermissions',
    label: 'التفويض الإداري الصامت',
    description: 'تعديل صلاحيات الأعضاء وإدارة الكادر دون المساس بحساب مطور المنصة.',
    group: 'governance',
    icon: 'user-cog',
  },
]);

export const PERMISSION_KEYS = Object.freeze(PERMISSIONS_CATALOG.map((item) => item.key));

/**
 * بناء خريطة الصلاحيات الافتراضية لكل دور وظيفي.
 * ملاحظة حوكمة: المراسلات السرية (canUseSecretChat) مغلقة افتراضياً للجميع عدا المطور.
 */
export function buildDefaultPermissionsForRole(role) {
  const base = {};
  for (const key of PERMISSION_KEYS) {
    base[key] = false;
  }

  if (role === ROLES.DEVELOPER) {
    for (const key of PERMISSION_KEYS) {
      base[key] = true;
    }
    return base;
  }

  if (role === ROLES.MANAGING_EDITOR) {
    return {
      ...base,
      canPublishDirect: true,
      canManageBreaking: true,
      canSendPublicPush: true,
      canReview: true,
      canViewAllPosts: true,
      canEditOthersPosts: true,
      canDeleteContent: true,
      canManageLive: true,
      canManageDossiers: true,
      canManageSections: true,
      canManageAds: true,
      canUseSecretChat: false,
      canViewAnalytics: true,
      canDelegatePermissions: true,
    };
  }

  if (role === ROLES.EDITOR) {
    return {
      ...base,
      canPublishDirect: true,
      canManageLive: true,
    };
  }

  // المراسل الميداني: عزل صامت ومراجعة إلزامية للمواد افتراضياً
  return base;
}

// -----------------------------------------------------------------------------
// 6. المحافظات اليمنية الـ 22 (نبض الميدان)
// -----------------------------------------------------------------------------
export const YEMEN_GOVERNORATES = Object.freeze([
  { id: 'taiz', name: 'تعز', region: 'الوسطى', featured: true },
  { id: 'aden', name: 'عدن', region: 'الجنوبية', featured: true },
  { id: 'sanaa_city', name: 'أمانة العاصمة (صنعاء)', region: 'الشمالية', featured: false },
  { id: 'sanaa', name: 'محافظة صنعاء', region: 'الشمالية', featured: false },
  { id: 'ibb', name: 'إب', region: 'الوسطى', featured: false },
  { id: 'hudaydah', name: 'الحديدة', region: 'الغربية', featured: false },
  { id: 'hadramaut', name: 'حضرموت', region: 'الشرقية', featured: false },
  { id: 'marib', name: 'مأرب', region: 'الشرقية', featured: false },
  { id: 'lahj', name: 'لحج', region: 'الجنوبية', featured: false },
  { id: 'abyan', name: 'أبين', region: 'الجنوبية', featured: false },
  { id: 'shabwah', name: 'شبوة', region: 'الشرقية', featured: false },
  { id: 'dhale', name: 'الضالع', region: 'الوسطى', featured: false },
  { id: 'bayda', name: 'البيضاء', region: 'الوسطى', featured: false },
  { id: 'dhamar', name: 'ذمار', region: 'الوسطى', featured: false },
  { id: 'hajjah', name: 'حجة', region: 'الشمالية', featured: false },
  { id: 'amran', name: 'عمران', region: 'الشمالية', featured: false },
  { id: 'saada', name: 'صعدة', region: 'الشمالية', featured: false },
  { id: 'jawf', name: 'الجوف', region: 'الشمالية', featured: false },
  { id: 'mahwit', name: 'المحويت', region: 'الغربية', featured: false },
  { id: 'raymah', name: 'ريمة', region: 'الغربية', featured: false },
  { id: 'mahrah', name: 'المهرة', region: 'الشرقية', featured: false },
  { id: 'socotra', name: 'أرخبيل سقطرى', region: 'الشرقية', featured: false },
]);

// -----------------------------------------------------------------------------
// 7. حالات المنشورات والسرية والقضايا والتغطيات الحية
// -----------------------------------------------------------------------------
export const POST_STATUSES = Object.freeze({
  DRAFT: 'draft',
  REVIEW: 'review',
  SCHEDULED: 'scheduled',
  PUBLISHED: 'published',
  ARCHIVED: 'archived',
});

export const POST_STATUS_META = Object.freeze({
  draft: { id: 'draft', label: 'مسودة', badgeClass: 'hp-badge-info', icon: 'file-text' },
  review: { id: 'review', label: 'قيد المراجعة', badgeClass: 'hp-badge-warning', icon: 'clock' },
  scheduled: { id: 'scheduled', label: 'مجدول', badgeClass: 'hp-badge-crimson', icon: 'calendar-clock' },
  published: { id: 'published', label: 'منشور', badgeClass: 'hp-badge-success', icon: 'check-circle-2' },
  archived: { id: 'archived', label: 'مؤرشف', badgeClass: 'hp-badge-danger', icon: 'archive' },
});

export const AUTHOR_VISIBILITY = Object.freeze({
  INSTITUTION: 'institution', // الافتراضي الدائم: «حجرية برس»
  PERSONAL: 'personal', // يتطلب مفتاحاً صريحاً + نافذة تأكيد زجاجية
});

export const DOSSIER_STATUSES = Object.freeze([
  { id: 'investigating', label: 'قيد التحقيق والمتابعة', badgeClass: 'hp-badge-crimson' },
  { id: 'monitoring', label: 'تحت الرصد الميداني', badgeClass: 'hp-badge-warning' },
  { id: 'completed', label: 'تحقيق مكتمل', badgeClass: 'hp-badge-success' },
  { id: 'archived', label: 'مؤرشف', badgeClass: 'hp-badge-info' },
]);

export const LIVE_STATUSES = Object.freeze([
  { id: 'active', label: 'تغطية نشطة', badgeClass: 'hp-badge-crimson' },
  { id: 'paused', label: 'متوقفة مؤقتاً', badgeClass: 'hp-badge-warning' },
  { id: 'archived', label: 'مؤرشفة', badgeClass: 'hp-badge-info' },
]);

export const LIVE_UPDATE_TYPES = Object.freeze([
  { id: 'breaking', label: 'عاجل', icon: 'zap' },
  { id: 'field', label: 'ميداني', icon: 'map-pin' },
  { id: 'statement', label: 'تصريح', icon: 'quote' },
  { id: 'visual', label: 'توثيق بصري', icon: 'camera' },
  { id: 'summary', label: 'ملخص', icon: 'list-checks' },
]);

// -----------------------------------------------------------------------------
// 8. الأقسام والمصادر الافتراضية وأوضاع الشعار والطوارئ
// -----------------------------------------------------------------------------
export const DEFAULT_SECTIONS = Object.freeze([
  {
    id: 'local',
    name: 'محليات الحجرية وتعز',
    subcategories: ['التربة والشمايتين', 'المعافر والمواسط', 'المخا والساحل', 'مدينة تعز', 'خدمات ومعيشة'],
  },
  {
    id: 'yemen',
    name: 'الشأن اليمني',
    subcategories: ['سياسة', 'اقتصاد ومعيشة', 'أمن وميدان', 'قضايا إنسانية'],
  },
  {
    id: 'reports',
    name: 'تقارير وتحقيقات',
    subcategories: ['تحقيقات استقصائية', 'قصص إنسانية', 'ملفات خاصة'],
  },
  {
    id: 'opinions',
    name: 'أقلام حجرية برس',
    subcategories: ['مقالات رأي', 'تحليلات', 'أعمدة صحفية'],
  },
  {
    id: 'culture',
    name: 'ثقافة ومجتمع',
    subcategories: ['تراث الحجرية', 'تعليم وشباب', 'رياضة'],
  },
  {
    id: 'arab_world',
    name: 'عربي ودولي',
    subcategories: ['الشأن العربي', 'دولي', 'جاليات ومغتربون'],
  },
]);

export const DEFAULT_SUGGESTED_SOURCES = Object.freeze([
  'حجرية برس — خاص',
  'مراسل حجرية برس في الحجرية',
  'مراسل حجرية برس في تعز',
  'مصادر محلية خاصة',
  'بيان رسمي',
  'وكالات أنباء',
]);

export const LOGO_MODES = Object.freeze({
  SQUARE_WITH_NAME: 'square_with_name',
  HORIZONTAL_WITH_NAME: 'horizontal_with_name',
  HORIZONTAL_ONLY: 'horizontal_only',
});

export const EMERGENCY_THEMES = Object.freeze({
  crimson: {
    id: 'crimson',
    label: 'قرمزي استنفار',
    accent: '#e11d48',
    glow: 'rgba(244, 63, 94, 0.24)',
    barBg: 'linear-gradient(90deg, #e11d48 0%, #f43f5e 100%)',
  },
  amber: {
    id: 'amber',
    label: 'كهرماني رصد',
    accent: '#d97706',
    glow: 'rgba(245, 158, 11, 0.24)',
    barBg: 'linear-gradient(90deg, #b45309 0%, #f59e0b 100%)',
  },
  slate: {
    id: 'slate',
    label: 'رمادي أزمة',
    accent: '#334155',
    glow: 'rgba(71, 85, 105, 0.24)',
    barBg: 'linear-gradient(90deg, #1e293b 0%, #475569 100%)',
  },
});

// -----------------------------------------------------------------------------
// 9. خريطة المسارات والشاشات (للتحميل الكسول المعزول عبر safeImport)
// -----------------------------------------------------------------------------
export const STUDIO_ROUTES = Object.freeze({
  dashboard: {
    id: 'dashboard',
    title: 'غرفة الأخبار',
    icon: 'layout-dashboard',
    modulePath: '../views/dashboard.js',
    phase: 3,
    requiresAuth: true,
  },
  notebook: {
    id: 'notebook',
    title: 'الدفتر المركّز',
    icon: 'plus',
    modulePath: '../views/notebook/notebook.js',
    phase: 1,
    requiresAuth: true,
  },
  posts: {
    id: 'posts',
    title: 'المنشورات والمراجعة',
    icon: 'newspaper',
    modulePath: '../views/posts.js',
    phase: 2,
    requiresAuth: true,
  },
  designer: {
    id: 'designer',
    title: 'مونتاج الصور',
    icon: 'image',
    modulePath: '../views/designer/designer.js',
    phase: 4,
    requiresAuth: true,
  },
  dossiers: {
    id: 'dossiers',
    title: 'القضايا الحية',
    icon: 'folder-lock',
    modulePath: '../views/dossiers.js',
    phase: 5,
    requiresAuth: true,
  },
  live: {
    id: 'live',
    title: 'التغطيات الحية',
    icon: 'radio',
    modulePath: '../views/live.js',
    phase: 6,
    requiresAuth: true,
  },
  staff: {
    id: 'staff',
    title: 'الكادر والصلاحيات',
    icon: 'users',
    modulePath: '../views/staff.js',
    phase: 7,
    requiresAuth: true,
  },
  chat: {
    id: 'chat',
    title: 'المراسلات السرية',
    icon: 'message-square-lock',
    modulePath: '../views/chat.js',
    phase: 8,
    requiresAuth: true,
    requiredPermission: 'canUseSecretChat',
  },
  alerts: {
    id: 'alerts',
    title: 'التنبيهات والطوارئ',
    icon: 'bell',
    modulePath: '../views/alerts.js',
    phase: 8,
    requiresAuth: true,
  },
  developer: {
    id: 'developer',
    title: 'مركز المطور',
    icon: 'sliders-horizontal',
    modulePath: '../views/developer.js',
    phase: 9,
    requiresAuth: true,
    developerOnly: true,
  },
  analytics: {
    id: 'analytics',
    title: 'الإحصائيات',
    icon: 'bar-chart-3',
    modulePath: '../views/analytics.js',
    phase: 9,
    requiresAuth: true,
    requiredPermission: 'canViewAnalytics',
  },
  notes: {
    id: 'notes',
    title: 'دفتر الملاحظات',
    icon: 'notebook-pen',
    modulePath: '../views/notes.js',
    phase: 9,
    requiresAuth: true,
  },
  support: {
    id: 'support',
    title: 'الدعم الفني',
    icon: 'life-buoy',
    modulePath: '../views/support.js',
    phase: 9,
    requiresAuth: true,
  },
  profile: {
    id: 'profile',
    title: 'حسابي والأمان',
    icon: 'user-circle-2',
    modulePath: '../views/profile.js',
    phase: 9,
    requiresAuth: true,
  },
});

// -----------------------------------------------------------------------------
// 10. قائمة الملفات الأساسية للفاحص الجراحي المدمج (المرحلة 0)
// -----------------------------------------------------------------------------
export const CORE_DIAGNOSTIC_FILES = Object.freeze([
  './index.html',
  './manifest.webmanifest',
  './offline.html',
  './sw.js',
  './assets/icons/studio-icon.svg',
  './css/tokens.css',
  './js/config/constants.js',
  './js/config/firebase-config.js',
  './js/config/bridge-client.js',
  './js/core/state.js',
  './js/core/ui.js',
  './js/core/auth.js',
  './js/core/diagnostics.js',
  './js/core/router.js',
  './js/views/login.js',
]);

// -----------------------------------------------------------------------------
// 11. مفاتيح التخزين المحلي الآمنة
// -----------------------------------------------------------------------------
export const STORAGE_KEYS = Object.freeze({
  LAST_ROUTE: 'hp_studio_last_route_v1',
  DRAFT_PREFIX: 'hp_studio_draft_v1_',
  BRIDGE_URL_OVERRIDE: 'hp_studio_bridge_url_v1',
  SESSION_ID: 'hp_studio_session_id_v1',
  PREVIEW_AS_JOURNALIST: 'hp_studio_preview_journalist_v1',
});

// === END OF js/config/constants.js ===
