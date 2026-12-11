// =============================================================================
// محرك البحث الذكي الخوارزمي العميق — استوديو وموقع حجرية برس (Hujariya Press)
// تطبيع عربي عميق + تحمّل الأخطاء الإملائية + مرادفات صحفية + ترجيح متعدد الحقول
// ملف مستقل تماماً (صفر تبعيات) — فائق السرعة على متصفحات الهواتف
// =============================================================================

/**
 * خريطة المرادفات الصحفية والتصميمية المعتمدة على مستوى النظام.
 * كل مجموعة تمثّل دلالات متقاربة يتعرف عليها المحرك بالاتجاهين تلقائياً.
 */
export const DEFAULT_JOURNALISM_SYNONYMS = Object.freeze([
  ['عاجل', 'خبر سريع', 'سريع', 'طارئ', 'هام', 'فوري', 'تطور', 'الان', 'breaking', 'urgent'],
  ['بطاقه', 'كارت', 'كارد', 'تصريح', 'اقتباس', 'مقوله', 'شخصيه', 'بورتريه', 'quote', 'card'],
  ['تقرير', 'تحقيق', 'ملف', 'قضيه', 'مقال', 'تحليل', 'قصه', 'رصد', 'report', 'dossier'],
  ['تغطيه', 'مباشر', 'ميداني', 'حي', 'لايف', 'متابعه', 'live', 'coverage'],
  ['صوره', 'غلاف', 'تصميم', 'قالب', 'بوستر', 'منشور', 'بوست', 'انفوجرافيك', 'template', 'poster'],
  ['اعلان', 'تنويه', 'بيان', 'بلاغ', 'تعميم', 'نعي', 'تعزيه', 'تهنئه', 'مباركه'],
  ['الحجريه', 'التربه', 'تعز', 'الشمايتين', 'المعافر', 'المواسط', 'المقاطره', 'الوازعيه', 'مقبنه'],
  ['رياضه', 'كره', 'مباراه', 'بطوله', 'نادي', 'ملعب', 'sport'],
  ['اقتصاد', 'صرف', 'اسعار', 'عمله', 'دولار', 'سعودي', 'سوق', 'معيشه', 'تجاره'],
  ['ثقافه', 'ادب', 'شعر', 'روايه', 'كتاب', 'فن', 'مسرح', 'تراث'],
  ['مسوده', 'مؤقت', 'غير منشور', 'draft'],
  ['مراجعه', 'تدقيق', 'اعتماد', 'معلق', 'بانتظار', 'review'],
  ['مجدول', 'موعد', 'توقيت', 'لاحقا', 'scheduled'],
  ['منشور', 'معتمد', 'مذاع', 'published'],
  ['صحفي', 'مراسل', 'محرر', 'كاتب', 'كادر', 'مدقق', 'مشرف'],
]);

const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EXTENDED_INDIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

// =============================================================================
// 1. التطبيع اللغوي العربي واستخلاص الجذر السريع
// =============================================================================

/**
 * تحويل الأرقام العربية والهندية إلى أرقام قياسية (0-9) لتوحيد البحث.
 */
function normalizeDigits(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const idxAr = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (idxAr !== -1) {
      out += String(idxAr);
      continue;
    }
    const idxFa = EXTENDED_INDIC_DIGITS.indexOf(ch);
    if (idxFa !== -1) {
      out += String(idxFa);
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * تطبيع النص العربي واللاتيني بالكامل للمقارنة الدقيقة دون حساسية للهمزات أو التشكيل.
 */
export function normalizeArabicText(raw) {
  if (raw === null || raw === undefined) return '';
  let text = String(raw);
  if (!text) return '';

  text = normalizeDigits(text)
    .toLowerCase()
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/\u0640/g, '') // إزالة التطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/لا/g, 'لا')
    .replace(/[^\u0600-\u06FFa-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return text;
}

/**
 * تجريد الكلمة العربية من أداة التعريف والسوابق الشائعة (الـ، والـ، بالـ، كالـ، فالـ، للـ)
 * مع حماية الكلمات القصيرة من البتر المخلّ بالمعنى.
 */
export function stripArabicPrefixes(token) {
  const clean = String(token || '').trim();
  if (clean.length < 4) return clean;

  if (
    (clean.startsWith('وال') ||
      clean.startsWith('بال') ||
      clean.startsWith('كال') ||
      clean.startsWith('فال')) &&
    clean.length >= 6
  ) {
    return clean.slice(3);
  }

  if (clean.startsWith('ال') && clean.length >= 5) {
    return clean.slice(2);
  }

  if (clean.startsWith('لل') && clean.length >= 5) {
    return clean.slice(2);
  }

  return clean;
}

/**
 * تقطيع النص المطبّع إلى كلمات فريدة مع الاحتفاظ بالجذر المجرّد من الـ التعريف.
 */
export function tokenizeArabic(raw) {
  const normalized = normalizeArabicText(raw);
  if (!normalized) return [];
  return normalized.split(' ').filter(Boolean);
}

// =============================================================================
// 2. بناء خريطة المرادفات الثنائية وتوسيع مصطلحات الاستعلام
// =============================================================================

function buildSynonymLookup(synonymGroups = DEFAULT_JOURNALISM_SYNONYMS) {
  const map = new Map();

  for (const group of synonymGroups) {
    if (!Array.isArray(group) || group.length < 2) continue;

    const normalizedEntries = [];
    for (const phrase of group) {
      const norm = normalizeArabicText(phrase);
      if (!norm) continue;
      normalizedEntries.push(norm);
      const stripped = stripArabicPrefixes(norm);
      if (stripped && stripped !== norm) {
        normalizedEntries.push(stripped);
      }
    }

    const uniqueGroup = Array.from(new Set(normalizedEntries));
    for (const term of uniqueGroup) {
      let bucket = map.get(term);
      if (!bucket) {
        bucket = new Set();
        map.set(term, bucket);
      }
      for (const peer of uniqueGroup) {
        if (peer !== term) bucket.add(peer);
      }
    }
  }

  return map;
}

const DEFAULT_SYNONYM_MAP = buildSynonymLookup(DEFAULT_JOURNALISM_SYNONYMS);

/**
 * توسيع مصطلح بحث واحد إلى مرادفاته المقترحة من القاموس الصحفي.
 */
export function getSynonymsForTerm(term, customSynonymMap = null) {
  const norm = normalizeArabicText(term);
  if (!norm) return [];
  const stem = stripArabicPrefixes(norm);
  const results = new Set();

  const collectFrom = (lookup) => {
    if (!lookup) return;
    const direct = lookup.get(norm);
    if (direct) direct.forEach((v) => results.add(v));
    if (stem !== norm) {
      const fromStem = lookup.get(stem);
      if (fromStem) fromStem.forEach((v) => results.add(v));
    }
  };

  collectFrom(DEFAULT_SYNONYM_MAP);
  collectFrom(customSynonymMap);
  return Array.from(results);
}

// =============================================================================
// 3. خوارزمية تحمّل الأخطاء الإملائية والتشابه (Damerau-Levenshtein + Bigrams)
// =============================================================================

/**
 * حساب مسافة Damerau-Levenshtein مع خروج مبكر لتحقيق أعلى سرعة على الجوال.
 * تدعم الحذف، الإضافة، الاستبدال، وتبديل حرفين متجاورين (مثل: عجال <-> عاجل).
 */
export function damerauLevenshtein(a, b, maxDistance = 3) {
  const lenA = a.length;
  const lenB = b.length;

  if (a === b) return 0;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;
  if (Math.abs(lenA - lenB) > maxDistance) return maxDistance + 1;

  const matrix = new Array(lenA + 1);
  for (let i = 0; i <= lenA; i += 1) {
    matrix[i] = new Int16Array(lenB + 1);
    matrix[i][0] = i;
  }
  for (let j = 0; j <= lenB; j += 1) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= lenA; i += 1) {
    let rowMin = maxDistance + 1;
    const chA = a[i - 1];

    for (let j = 1; j <= lenB; j += 1) {
      const chB = b[j - 1];
      const cost = chA === chB ? 0 : 1;

      let cell = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );

      // تبديل حرفين متجاورين بتكلفة 1
      if (
        i > 1 &&
        j > 1 &&
        chA === b[j - 2] &&
        a[i - 2] === chB
      ) {
        cell = Math.min(cell, matrix[i - 2][j - 2] + 1);
      }

      matrix[i][j] = cell;
      if (cell < rowMin) rowMin = cell;
    }

    if (rowMin > maxDistance) {
      return maxDistance + 1;
    }
  }

  return matrix[lenA][lenB];
}

/**
 * حساب معامل تشابه الثنائيات (Sørensen–Dice) للكلمات المتوسطة والطويلة.
 */
function bigramDiceSimilarity(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  const mapA = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    mapA.set(bg, (mapA.get(bg) || 0) + 1);
  }

  let intersections = 0;
  for (let j = 0; j < b.length - 1; j += 1) {
    const bg = b.slice(j, j + 2);
    const count = mapA.get(bg) || 0;
    if (count > 0) {
      mapA.set(bg, count - 1);
      intersections += 1;
    }
  }

  return (2 * intersections) / (a.length - 1 + (b.length - 1));
}

/**
 * تقييم درجة تطابق كلمة بحث واحدة مع كلمة هدف (من 0 إلى 1).
 */
export function computeTokenScore(queryToken, targetToken) {
  if (!queryToken || !targetToken) return 0;

  if (queryToken === targetToken) return 1.0;

  const qStem = stripArabicPrefixes(queryToken);
  const tStem = stripArabicPrefixes(targetToken);

  if (qStem === tStem) return 0.96;

  // تطابق البادئة (الأكثر شيوعاً أثناء الكتابة الفورية)
  if (targetToken.startsWith(queryToken) || tStem.startsWith(qStem)) {
    const ratio = qStem.length / Math.max(tStem.length, 1);
    return 0.84 + Math.min(0.12, ratio * 0.12);
  }

  // احتواء مباشر داخل الكلمة للكلمات ذات 3 أحرف فأكثر
  if (qStem.length >= 3 && tStem.includes(qStem)) {
    return 0.74;
  }

  // تسامح الأخطاء الإملائية (Fuzzy Matching)
  if (qStem.length >= 3 && tStem.length >= 3) {
    const maxAllowedDist = qStem.length >= 6 ? 2 : 1;
    const dist = damerauLevenshtein(qStem, tStem, maxAllowedDist);
    if (dist <= maxAllowedDist) {
      const maxLen = Math.max(qStem.length, tStem.length);
      return Math.max(0.56, 0.82 - (dist / maxLen) * 0.55);
    }

    // تشابه الثنائيات للكلمات الطويلة المتقاربة
    if (qStem.length >= 4 && tStem.length >= 4) {
      const dice = bigramDiceSimilarity(qStem, tStem);
      if (dice >= 0.64) {
        return dice * 0.72;
      }
    }
  }

  return 0;
}

// =============================================================================
// 4. استخراج الحقول وبناء الفهرس السريع (Zero-Latency Mobile Search)
// =============================================================================

function readFieldValue(item, keyOrGetter) {
  if (typeof keyOrGetter === 'function') {
    try {
      return keyOrGetter(item);
    } catch {
      return '';
    }
  }
  if (!item || typeof item !== 'object' || typeof keyOrGetter !== 'string') return '';

  if (!keyOrGetter.includes('.')) {
    return item[keyOrGetter];
  }

  const parts = keyOrGetter.split('.');
  let cursor = item;
  for (const part of parts) {
    if (cursor == null || typeof cursor !== 'object') return '';
    cursor = cursor[part];
  }
  return cursor;
}

function flattenFieldToString(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    return value.map((v) => flattenFieldToString(v)).filter(Boolean).join(' ');
  }
  if (typeof value === 'object') {
    return Object.values(value).map((v) => flattenFieldToString(v)).filter(Boolean).join(' ');
  }
  return String(value);
}

function normalizeFieldConfigs(fields) {
  if (!Array.isArray(fields) || fields.length === 0) {
    return [
      { key: 'title', weight: 3.2 },
      { key: 'name', weight: 3.2 },
      { key: 'tags', weight: 2.4 },
      { key: 'category', weight: 1.8 },
      { key: 'description', weight: 1.2 },
    ];
  }

  return fields.map((f) => {
    if (typeof f === 'string') {
      return { key: f, weight: 1.5 };
    }
    return {
      key: f.key || f.getter,
      weight: Number(f.weight) > 0 ? Number(f.weight) : 1.0,
    };
  });
}

function prepareIndexedRecord(item, fieldConfigs, pinnedKey) {
  const preparedFields = [];
  let combinedNormalized = '';

  for (const cfg of fieldConfigs) {
    const rawStr = flattenFieldToString(readFieldValue(item, cfg.key));
    const norm = normalizeArabicText(rawStr);
    if (!norm) continue;

    const tokens = norm.split(' ').filter(Boolean);
    preparedFields.push({
      weight: cfg.weight,
      norm,
      tokens,
    });
    combinedNormalized = combinedNormalized ? `${combinedNormalized} ${norm}` : norm;
  }

  const isPinned =
    typeof pinnedKey === 'function'
      ? Boolean(pinnedKey(item))
      : Boolean(pinnedKey && item && item[pinnedKey]);

  return {
    item,
    isPinned,
    fields: preparedFields,
    combinedNormalized,
  };
}

/**
 * تقييم سجل مفهرس واحد أمام استعلام بحث محلّل.
 */
function scoreIndexedRecord(
  record,
  {
    normalizedQuery,
    queryTokens,
    tokenSynonymsList,
    phraseSynonyms,
    pinnedBoost,
  }
) {
  if (record.fields.length === 0) return { score: 0, matchedCount: 0 };

  let totalScore = 0;
  let exactPhraseBonus = 0;

  // 1) مكافأة تطابق العبارة الكاملة (Exact / Substring Phrase Match)
  for (const f of record.fields) {
    if (f.norm === normalizedQuery) {
      exactPhraseBonus = Math.max(exactPhraseBonus, 3.0 * f.weight);
    } else if (f.norm.startsWith(normalizedQuery)) {
      exactPhraseBonus = Math.max(exactPhraseBonus, 2.1 * f.weight);
    } else if (normalizedQuery.length >= 3 && f.norm.includes(normalizedQuery)) {
      exactPhraseBonus = Math.max(exactPhraseBonus, 1.45 * f.weight);
    }

    // فحص مرادفات العبارة الكاملة (مثل: "خبر سريع" -> "عاجل")
    for (const pSyn of phraseSynonyms) {
      if (f.norm.includes(pSyn)) {
        exactPhraseBonus = Math.max(exactPhraseBonus, 1.15 * f.weight);
      }
    }
  }

  totalScore += exactPhraseBonus;

  // 2) تقييم كل كلمة من الاستعلام عبر الحقول الموزونة + المرادفات
  let matchedCount = 0;

  for (let tIdx = 0; tIdx < queryTokens.length; tIdx += 1) {
    const qToken = queryTokens[tIdx];
    const synonyms = tokenSynonymsList[tIdx] || [];
    let bestForToken = 0;

    for (const f of record.fields) {
      // تطابق مباشر أو ضبابي مع كلمات الحقل
      for (const targetTok of f.tokens) {
        const directScore = computeTokenScore(qToken, targetTok);
        if (directScore > 0) {
          const weighted = directScore * f.weight;
          if (weighted > bestForToken) bestForToken = weighted;
          if (directScore === 1.0) break;
        }
      }

      // تطابق عبر المرادفات الصحفية (بوزن 0.72 من التطابق الأصلي)
      if (synonyms.length > 0 && bestForToken < f.weight * 0.85) {
        for (const syn of synonyms) {
          if (syn.includes(' ')) {
            if (f.norm.includes(syn)) {
              const weightedSyn = 0.72 * f.weight;
              if (weightedSyn > bestForToken) bestForToken = weightedSyn;
            }
          } else {
            for (const targetTok of f.tokens) {
              const synScore = computeTokenScore(syn, targetTok);
              if (synScore >= 0.74) {
                const weightedSyn = synScore * 0.72 * f.weight;
                if (weightedSyn > bestForToken) bestForToken = weightedSyn;
                break;
              }
            }
          }
        }
      }
    }

    if (bestForToken > 0) {
      matchedCount += 1;
      totalScore += bestForToken;
    }
  }

  // اشتراط نسبة تغطية منطقية للاستعلامات متعددة الكلمات لمنع تسرب نتائج غير مرتبطة
  if (queryTokens.length >= 2) {
    const coverage = matchedCount / queryTokens.length;
    if (coverage < 0.5 && exactPhraseBonus === 0) {
      return { score: 0, matchedCount };
    }
    // مكافأة إضافية إذا تطابقت جميع كلمات الاستعلام معاً
    if (coverage === 1) {
      totalScore *= 1.22;
    }
  } else if (matchedCount === 0 && exactPhraseBonus === 0) {
    return { score: 0, matchedCount: 0 };
  }

  // مكافأة خفيفة للعناصر المثبتة من الإدارة (فقط إذا طابقت البحث فعلياً)
  if (record.isPinned && pinnedBoost > 0 && totalScore > 0) {
    totalScore += pinnedBoost;
  }

  return { score: totalScore, matchedCount };
}

// =============================================================================
// 5. الواجهة البرمجية العامة للمحرك (فهرس فوري + دالة بحث مباشرة)
// =============================================================================

/**
 * إنشاء فهرس بحث ذكي مسبق التجهيز لقائمة عناصر (مثالي للقوالب والمنشورات والكادر).
 * يتيح البحث الفوري مع كل حرف دون إعادة تطبيع البيانات في كل ضغطة مفتاح.
 */
export function createSmartSearchIndex(
  items = [],
  {
    fields = null,
    pinnedKey = 'isPinned',
    customSynonyms = null,
    pinnedBoost = 0.45,
    minScore = 0.45,
  } = {}
) {
  const fieldConfigs = normalizeFieldConfigs(fields);
  const customSynonymMap = Array.isArray(customSynonyms)
    ? buildSynonymLookup(customSynonyms)
    : null;

  let records = (Array.isArray(items) ? items : []).map((item) =>
    prepareIndexedRecord(item, fieldConfigs, pinnedKey)
  );

  const search = (
    query = '',
    { limit = 0, withMeta = false, sortPinnedFirstWhenEmpty = true } = {}
  ) => {
    const normalizedQuery = normalizeArabicText(query);

    // عند فراغ البحث نعيد القائمة كاملة مع إظهار المثبّت من الإدارة أولاً
    if (!normalizedQuery) {
      let ordered = records;
      if (sortPinnedFirstWhenEmpty) {
        ordered = [...records].sort((a, b) => Number(b.isPinned) - Number(a.isPinned));
      }
      const sliced = limit > 0 ? ordered.slice(0, limit) : ordered;
      return withMeta
        ? sliced.map((r) => ({ item: r.item, score: r.isPinned ? 1 : 0, isPinned: r.isPinned }))
        : sliced.map((r) => r.item);
    }

    const queryTokens = normalizedQuery.split(' ').filter(Boolean);
    const phraseSynonyms = getSynonymsForTerm(normalizedQuery, customSynonymMap);
    const tokenSynonymsList = queryTokens.map((tok) =>
      getSynonymsForTerm(tok, customSynonymMap)
    );

    const hits = [];
    for (const rec of records) {
      const { score, matchedCount } = scoreIndexedRecord(rec, {
        normalizedQuery,
        queryTokens,
        tokenSynonymsList,
        phraseSynonyms,
        pinnedBoost,
      });

      if (score >= minScore) {
        hits.push({
          item: rec.item,
          score,
          matchedCount,
          isPinned: rec.isPinned,
        });
      }
    }

    hits.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return Number(b.isPinned) - Number(a.isPinned);
    });

    const sliced = limit > 0 ? hits.slice(0, limit) : hits;
    return withMeta ? sliced : sliced.map((h) => h.item);
  };

  const updateItems = (nextItems = []) => {
    records = (Array.isArray(nextItems) ? nextItems : []).map((item) =>
      prepareIndexedRecord(item, fieldConfigs, pinnedKey)
    );
  };

  return {
    search,
    updateItems,
    get size() {
      return records.length;
    },
  };
}

/**
 * دالة بحث ذكي مباشرة للاستخدام السريع في أي شاشة دون بناء فهرس منفصل.
 */
export function smartSearch(items, query, options = {}) {
  const index = createSmartSearchIndex(items, options);
  return index.search(query, options);
}

export default {
  DEFAULT_JOURNALISM_SYNONYMS,
  normalizeArabicText,
  stripArabicPrefixes,
  tokenizeArabic,
  getSynonymsForTerm,
  damerauLevenshtein,
  computeTokenScore,
  createSmartSearchIndex,
  smartSearch,
};

// === END OF js/core/smart-search.js ===
