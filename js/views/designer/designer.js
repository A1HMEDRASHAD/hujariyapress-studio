// =============================================================================
// شاشة «استوديو التصميم الاحترافي» (نمط PixelLab) — استوديو حجرية برس
// شاشة ثابتة 100dvh بلا تمرير عمودي + سحب وتكبير وتدوير باللمس + نقر مزدوج للتحرير
// دعم كامل للشعارات والصور المفرغة (PNG) + خلفية شفافة + أشكال + نصوص متعددة
// درج الطبقات الجانبي + 5 فئات أدوات أفقية + سحب خبر + مشاريع محلية + قوالب JSON
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import { ORG_INFO } from '../../config/constants.js';
import { goBack, navigateTo, setFullscreenMode } from '../../core/router.js';
import { createSmartSearchIndex } from '../../core/smart-search.js';
import * as appState from '../../core/state.js';
import {
  confirmModal,
  copyToClipboard,
  escapeAttr,
  escapeHtml,
  formatBytesAr,
  formatRelativeTimeAr,
  iconHtml,
  promptModal,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import { uploadCanvasImage } from '../../services/media-service.js';
import { listStudioPosts } from '../../services/posts-service.js';
import {
  BUILTIN_TEMPLATES,
  CANVAS_SIZE_PRESETS,
  GEMINI_TEMPLATE_SPEC_PROMPT,
  PHOTO_FILTER_PRESETS,
  buildDefaultEditorStateForTemplate,
  createExtraImageLayer,
  createExtraShapeLayer,
  createExtraTitleLayer,
  deleteCustomTemplate,
  downloadCanvasImage,
  exportTemplateJsonFromState,
  getAvailableTemplateFonts,
  listStudioTemplates,
  renderTemplateToCanvas,
  saveCustomTemplate,
  shareCanvasImage,
  toggleUserPinnedTemplate,
  validateAndNormalizeTemplateJson,
} from '../../services/templates-service.js';
import { clearAdaptiveDock } from '../../shell/dock.js';

const SAVED_PROJECTS_KEY = 'hp_designer_projects_v1';
const MAX_HISTORY_STEPS = 40;
const MAX_SAVED_PROJECTS = 20;

const COLOR_SWATCHES = Object.freeze([
  '#ffffff',
  '#1e161d',
  '#d91b3e',
  '#f43f5e',
  '#ffe4e6',
  '#facc15',
  '#0f766e',
  '#1d4ed8',
  '#ea580c',
  '#64748b',
]);

const PILL_BG_SWATCHES = Object.freeze([
  { id: 'none', css: '' },
  { id: 'rgba(20,12,18,0.78)', css: '#140c12' },
  { id: 'rgba(217,27,62,0.92)', css: '#d91b3e' },
  { id: 'rgba(255,255,255,0.92)', css: '#ffffff' },
  { id: 'rgba(15,118,110,0.92)', css: '#0f766e' },
  { id: 'rgba(29,78,216,0.9)', css: '#1d4ed8' },
  { id: 'rgba(180,83,9,0.92)', css: '#b45309' },
]);

const BG_GRADIENT_PRESETS = Object.freeze([
  { label: 'قرمزي ليلي', start: '#16080f', end: '#470618' },
  { label: 'أبيض صافي', start: '#ffffff', end: '#ffffff' },
  { label: 'نهاري وردي', start: '#ffffff', end: '#ffe4e6' },
  { label: 'كحلي إخباري', start: '#0f172a', end: '#1e3a8a' },
  { label: 'زمردي ميداني', start: '#042f2e', end: '#0f766e' },
  { label: 'فحمي أنيق', start: '#18181b', end: '#3f3f46' },
  { label: 'ذهبي دافئ', start: '#451a03', end: '#b45309' },
]);

// =============================================================================
// 1. تحميل التنسيقات، التخزين المحلي، والأدوات الحسابية الدقيقة
// =============================================================================

function ensureDesignerStylesheet() {
  if (document.getElementById('hp-designer-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-designer-css';
  link.rel = 'stylesheet';
  link.href = './css/designer.css';
  document.head.appendChild(link);
}

function cloneState(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function normalizeDeg(deg) {
  let d = Math.round(deg) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

function readSavedProjects() {
  try {
    const raw = window.localStorage.getItem(SAVED_PROJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSavedProjects(list) {
  try {
    window.localStorage.setItem(
      SAVED_PROJECTS_KEY,
      JSON.stringify(list.slice(0, MAX_SAVED_PROJECTS))
    );
    return true;
  } catch {
    return false;
  }
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لاستوديو التصميم الاحترافي (PixelLab Architecture)
// =============================================================================

export async function renderDesignerView(container, params = {}) {
  if (!container) return () => {};
  ensureDesignerStylesheet();
  setFullscreenMode(true);
  clearAdaptiveDock();
  document.body.dataset.designerLock = 'on';

  let disposed = false;
  let canvasRenderRaf = 0;
  let historyDebounceTimer = null;
  let resizeObserver = null;
  let isBusyExport = false;

  const state = appState.getState();
  const canManageCloudTemplates =
    appState.isAdmin(state) || appState.isDeveloper(state);

  // القوالب والبحث الذكي
  let allTemplates = BUILTIN_TEMPLATES.map((t) => ({ ...t }));
  const templateSearchIndex = createSmartSearchIndex(allTemplates, {
    fields: [
      { key: 'name', weight: 3.6 },
      { key: 'category', weight: 2.6 },
      { key: 'tags', weight: 2.5 },
      { key: 'description', weight: 1.2 },
    ],
    pinnedKey: 'isPinned',
  });

  let templateQuery = '';
  let selectedTemplateId =
    String(params?.templateId || '').trim() || allTemplates[0]?.id || '';
  if (!allTemplates.some((t) => t.id === selectedTemplateId)) {
    selectedTemplateId = allTemplates[0]?.id || '';
  }

  let editorState = buildDefaultEditorStateForTemplate(
    allTemplates.find((t) => t.id === selectedTemplateId) || allTemplates[0],
    {
      title: String(params?.title || ''),
      source: String(params?.source || ''),
    }
  );
  let photoSrc = String(params?.photoUrl || '').trim();
  const createdObjectUrls = [];

  // سجل التراجع والإعادة (Undo / Redo)
  let historyStack = [cloneState(editorState)];
  let historyIndex = 0;

  // حالة الواجهة الثابتة
  let activeCat = 'text'; // templates | text | elements | bg | fx
  let activeTool = ''; // اسم الأداة المفتوحة داخل الدرج المدمج أسفل الصورة (فارغ = مغلق لمساحة صورة قصوى)
  let selectedLayer = 'headline'; // '' | 'headline' | 'badge' | 'logo' | 'photo' | 'extra:<id>' | 'img:<id>' | 'shape:<id>'
  let showGrid = false;
  let layersDrawerOpen = false;
  let activeSheet = ''; // '' | 'add' | 'export' | 'edit-text' | 'news' | 'projects' | 'json'
  let latestHitBoxes = [];
  let recentPostsCache = null;
  let isLoadingPosts = false;
  let jsonDraft = '';
  let jsonPreviewTemplate = null;

  const getSelectedTemplate = () =>
    jsonPreviewTemplate ||
    allTemplates.find((t) => t.id === selectedTemplateId) ||
    allTemplates[0] ||
    BUILTIN_TEMPLATES[0];

  // تحميل القوالب السحابية بالتوازي دون تعطيل فتح المحرر
  listStudioTemplates()
    .then((loaded) => {
      if (disposed || !Array.isArray(loaded) || loaded.length === 0) return;
      allTemplates = loaded;
      templateSearchIndex.updateItems(allTemplates);
      if (activeCat === 'templates' && activeTool === 'tpl-list') {
        renderPropTrayUI();
      }
    })
    .catch(() => {});

  // ===========================================================================
  // 3. مساعدات التعامل الموحّد مع الطبقات (نص / شارة / شعار / صورة مفرغة / شكل)
  // ===========================================================================

  const findExtraTitle = (id) => (editorState.extraTitles || []).find((t) => t.id === id) || null;
  const findExtraImage = (id) => (editorState.extraImages || []).find((t) => t.id === id) || null;
  const findExtraShape = (id) => (editorState.extraShapes || []).find((t) => t.id === id) || null;

  const isLayerLocked = (key) => {
    if (!key) return false;
    if (key === 'headline') return Boolean(editorState.headlineLocked);
    if (key === 'badge') return Boolean(editorState.badgeLocked);
    if (key === 'logo') return Boolean(editorState.logoLocked);
    if (key === 'photo') return Boolean(editorState.photoLocked);
    if (key.startsWith('extra:')) return Boolean(findExtraTitle(key.slice(6))?.locked);
    if (key.startsWith('img:')) return Boolean(findExtraImage(key.slice(4))?.locked);
    if (key.startsWith('shape:')) return Boolean(findExtraShape(key.slice(6))?.locked);
    return false;
  };

  const getLayerLabel = (key = selectedLayer) => {
    if (!key) return 'اضغط على أي عنصر للتحكم';
    if (key === 'headline') return 'العنوان الرئيسي';
    if (key === 'badge') return 'الشارة (عاجل)';
    if (key === 'logo') return 'شعار الموقع';
    if (key === 'photo') return 'الصورة الخلفية';
    if (key.startsWith('extra:')) {
      const idx = (editorState.extraTitles || []).findIndex((t) => t.id === key.slice(6));
      const item = findExtraTitle(key.slice(6));
      const snippet = String(item?.text || '').trim().slice(0, 18);
      return snippet || `نص إضافي ${idx + 1}`;
    }
    if (key.startsWith('img:')) {
      const item = findExtraImage(key.slice(4));
      return item?.label || 'صورة مفرغة';
    }
    if (key.startsWith('shape:')) {
      const item = findExtraShape(key.slice(6));
      return item?.label || 'شكل هندسي';
    }
    return 'طبقة نشطة';
  };

  const isTextLikeLayer = (key = selectedLayer) =>
    key === 'headline' || key === 'badge' || key.startsWith('extra:');

  const isElementLikeLayer = (key = selectedLayer) =>
    key === 'logo' || key.startsWith('img:') || key.startsWith('shape:');

  const countActiveLayers = () => {
    let n = 0;
    if (editorState.showHeadline !== false) n += 1;
    if (editorState.showBadge !== false && String(editorState.badgeText || '').trim()) n += 1;
    if (editorState.showLogo) n += 1;
    if (photoSrc && editorState.photoFrame !== 'none') n += 1;
    n += (editorState.extraTitles || []).length;
    n += (editorState.extraImages || []).length;
    n += (editorState.extraShapes || []).length;
    return n;
  };

  const getLayerCoords = (key) => {
    if (key === 'headline') {
      return { x: Number(editorState.textXPercent ?? 92), y: Number(editorState.textYPercent ?? 62) };
    }
    if (key === 'badge') {
      return {
        x: Number(editorState.badgeXPercent ?? 92),
        y: Number(editorState.badgeYPercent ?? 6.5),
      };
    }
    if (key === 'logo') {
      return { x: Number(editorState.logoXPercent ?? 12), y: Number(editorState.logoYPercent ?? 10) };
    }
    if (key === 'photo') {
      return { x: Number(editorState.photoOffsetX ?? 0), y: Number(editorState.photoOffsetY ?? 0) };
    }
    if (key.startsWith('extra:')) {
      const t = findExtraTitle(key.slice(6));
      return t ? { x: Number(t.xPercent ?? 50), y: Number(t.yPercent ?? 44) } : { x: 50, y: 50 };
    }
    if (key.startsWith('img:')) {
      const im = findExtraImage(key.slice(4));
      return im ? { x: Number(im.xPercent ?? 50), y: Number(im.yPercent ?? 35) } : { x: 50, y: 50 };
    }
    if (key.startsWith('shape:')) {
      const sh = findExtraShape(key.slice(6));
      return sh ? { x: Number(sh.xPercent ?? 50), y: Number(sh.yPercent ?? 50) } : { x: 50, y: 50 };
    }
    return { x: 50, y: 50 };
  };

  const setLayerCoords = (key, nx, ny) => {
    if (key === 'photo') {
      editorState.photoOffsetX = Math.round(clamp(nx, -100, 100));
      editorState.photoOffsetY = Math.round(clamp(ny, -100, 100));
      return { x: editorState.photoOffsetX, y: editorState.photoOffsetY, snapX: false, snapY: false };
    }

    const snapX = Math.abs(nx - 50) <= 2.2;
    const snapY = Math.abs(ny - 50) <= 2.2;
    const x = snapX ? 50 : Math.round(clamp(nx, 3, 97));
    const y = snapY ? 50 : Math.round(clamp(ny, 3, 95));

    if (key === 'headline') {
      editorState.textXPercent = clamp(x, 4, 96);
      editorState.textYPercent = clamp(y, 4, 90);
    } else if (key === 'badge') {
      editorState.badgeXPercent = clamp(x, 4, 96);
      editorState.badgeYPercent = clamp(y, 2, 90);
    } else if (key === 'logo') {
      editorState.logoXPercent = x;
      editorState.logoYPercent = y;
    } else if (key.startsWith('extra:')) {
      const t = findExtraTitle(key.slice(6));
      if (t) {
        t.xPercent = x;
        t.yPercent = y;
      }
    } else if (key.startsWith('img:')) {
      const im = findExtraImage(key.slice(4));
      if (im) {
        im.xPercent = x;
        im.yPercent = y;
      }
    } else if (key.startsWith('shape:')) {
      const sh = findExtraShape(key.slice(6));
      if (sh) {
        sh.xPercent = x;
        sh.yPercent = y;
      }
    }

    return { x, y, snapX, snapY };
  };

  const getLayerScaleAndRot = (key) => {
    if (key === 'headline') {
      return { size: Number(editorState.fontSize ?? 56), rot: Number(editorState.headlineRotation ?? 0) };
    }
    if (key === 'badge') {
      return { size: Number(editorState.badgeScale ?? 100), rot: Number(editorState.badgeRotation ?? 0) };
    }
    if (key === 'logo') {
      return { size: Number(editorState.logoSize ?? 120), rot: Number(editorState.logoRotation ?? 0) };
    }
    if (key === 'photo') {
      return { size: Number(editorState.photoScale ?? 100), rot: Number(editorState.photoRotation ?? 0) };
    }
    if (key.startsWith('extra:')) {
      const t = findExtraTitle(key.slice(6));
      return t
        ? { size: Number(t.fontSize ?? 44), rot: Number(t.rotation ?? 0) }
        : { size: 44, rot: 0 };
    }
    if (key.startsWith('img:')) {
      const im = findExtraImage(key.slice(4));
      return im
        ? { size: Number(im.size ?? 260), rot: Number(im.rotation ?? 0) }
        : { size: 260, rot: 0 };
    }
    if (key.startsWith('shape:')) {
      const sh = findExtraShape(key.slice(6));
      return sh
        ? { size: Number(sh.widthPercent ?? 42), hSize: Number(sh.heightPercent ?? 14), rot: Number(sh.rotation ?? 0) }
        : { size: 42, hSize: 14, rot: 0 };
    }
    return { size: 100, rot: 0 };
  };

  const setLayerScaleAndRot = (key, nextSize, nextRot, initialHSize = null, ratio = 1) => {
    const rot = normalizeDeg(nextRot);
    const snappedRot = Math.abs(rot) <= 4 ? 0 : Math.abs(Math.abs(rot) - 90) <= 4 ? Math.sign(rot) * 90 : rot;

    if (key === 'headline') {
      editorState.fontSize = Math.round(clamp(nextSize, 20, 120));
      editorState.headlineRotation = snappedRot;
      return `${editorState.fontSize}px • ${snappedRot}°`;
    }
    if (key === 'badge') {
      editorState.badgeScale = Math.round(clamp(nextSize, 55, 165));
      editorState.badgeRotation = snappedRot;
      return `${editorState.badgeScale}% • ${snappedRot}°`;
    }
    if (key === 'logo') {
      editorState.logoSize = Math.round(clamp(nextSize, 44, 460));
      editorState.logoRotation = snappedRot;
      return `${editorState.logoSize}px • ${snappedRot}°`;
    }
    if (key === 'photo') {
      editorState.photoScale = Math.round(clamp(nextSize, 60, 280));
      editorState.photoRotation = snappedRot;
      return `${editorState.photoScale}% • ${snappedRot}°`;
    }
    if (key.startsWith('extra:')) {
      const t = findExtraTitle(key.slice(6));
      if (t) {
        t.fontSize = Math.round(clamp(nextSize, 16, 120));
        t.rotation = snappedRot;
        return `${t.fontSize}px • ${snappedRot}°`;
      }
    }
    if (key.startsWith('img:')) {
      const im = findExtraImage(key.slice(4));
      if (im) {
        im.size = Math.round(clamp(nextSize, 44, 820));
        im.rotation = snappedRot;
        return `${im.size}px • ${snappedRot}°`;
      }
    }
    if (key.startsWith('shape:')) {
      const sh = findExtraShape(key.slice(6));
      if (sh) {
        sh.widthPercent = Math.round(clamp(nextSize, 4, 100));
        if (initialHSize !== null) {
          sh.heightPercent = Math.round(clamp(initialHSize * ratio, 2, 100));
        }
        sh.rotation = snappedRot;
        return `${sh.widthPercent}% • ${snappedRot}°`;
      }
    }
    return '';
  };

  // ===========================================================================
  // 4. سجل التراجع والإعادة + ضبط حجم اللوحة تلقائياً + إعادة الرسم الحي
  // ===========================================================================

  const syncTopBarMeta = () => {
    const undoBtn = container.querySelector('[data-px-top="undo"]');
    const redoBtn = container.querySelector('[data-px-top="redo"]');
    const layersBadge = container.querySelector('[data-px-layers-count]');
    if (undoBtn instanceof HTMLButtonElement) undoBtn.disabled = historyIndex <= 0;
    if (redoBtn instanceof HTMLButtonElement) {
      redoBtn.disabled = historyIndex >= historyStack.length - 1;
    }
    if (layersBadge) {
      layersBadge.textContent = String(countActiveLayers());
    }
  };

  const pushHistoryNow = () => {
    if (historyDebounceTimer) {
      window.clearTimeout(historyDebounceTimer);
      historyDebounceTimer = null;
    }
    const snap = cloneState(editorState);
    const prev = historyStack[historyIndex];
    if (prev && JSON.stringify(prev) === JSON.stringify(snap)) return;

    historyStack = historyStack.slice(0, historyIndex + 1);
    historyStack.push(snap);
    if (historyStack.length > MAX_HISTORY_STEPS) historyStack.shift();
    historyIndex = historyStack.length - 1;
    syncTopBarMeta();
  };

  const scheduleHistoryPush = () => {
    if (historyDebounceTimer) window.clearTimeout(historyDebounceTimer);
    historyDebounceTimer = window.setTimeout(() => {
      historyDebounceTimer = null;
      if (!disposed) pushHistoryNow();
    }, 420);
  };

  const handleUndo = () => {
    if (historyIndex <= 0) return;
    historyIndex -= 1;
    editorState = cloneState(historyStack[historyIndex]);
    syncTopBarMeta();
    renderHudUI();
    renderPropTrayUI();
    if (layersDrawerOpen) renderLayersDrawerUI();
    fitCanvasToStage();
    scheduleCanvasRedraw();
  };

  const handleRedo = () => {
    if (historyIndex >= historyStack.length - 1) return;
    historyIndex += 1;
    editorState = cloneState(historyStack[historyIndex]);
    syncTopBarMeta();
    renderHudUI();
    renderPropTrayUI();
    if (layersDrawerOpen) renderLayersDrawerUI();
    fitCanvasToStage();
    scheduleCanvasRedraw();
  };

  /**
   * ضبط مقاس حاوية الـ Canvas بدقة ليأخذ أكبر مساحة ممكنة داخل الشاشة الثابتة بدون أي تمرير.
   */
  const fitCanvasToStage = () => {
    const stage = container.querySelector('#px-stage');
    const frame = container.querySelector('#px-canvas-frame');
    if (!(stage instanceof HTMLElement) || !(frame instanceof HTMLElement)) return;

    const availW = Math.max(120, stage.clientWidth - 24);
    const availH = Math.max(120, stage.clientHeight - 48);
    const ratio =
      (Number(editorState.canvasWidth) || 1080) / (Number(editorState.canvasHeight) || 1080);

    let w = availW;
    let h = w / ratio;
    if (h > availH) {
      h = availH;
      w = h * ratio;
    }

    frame.style.width = `${Math.floor(w)}px`;
    frame.style.height = `${Math.floor(h)}px`;
  };

  const scheduleCanvasRedraw = () => {
    if (canvasRenderRaf) window.cancelAnimationFrame(canvasRenderRaf);
    canvasRenderRaf = window.requestAnimationFrame(async () => {
      canvasRenderRaf = 0;
      if (disposed) return;
      const canvas = container.querySelector('#px-canvas');
      if (!(canvas instanceof HTMLCanvasElement)) return;
      const res = await renderTemplateToCanvas(
        canvas,
        getSelectedTemplate(),
        editorState,
        photoSrc,
        { selectedLayerKey: selectedLayer }
      );
      if (res && Array.isArray(res.hitBoxes)) {
        latestHitBoxes = res.hitBoxes;
      }
    });
  };

  // ===========================================================================
  // 5. شريط الحالة العائم فوق اللوحة (HUD) + التفاعل المباشر باللمس بإصبع وإصبعين
  // ===========================================================================

  const renderHudUI = () => {
    const hudHost = container.querySelector('[data-px-stage-hud]');
    if (!hudHost) return;

    const label = getLayerLabel(selectedLayer);
    const canEdit = isTextLikeLayer(selectedLayer);
    const canDup =
      selectedLayer.startsWith('extra:') ||
      selectedLayer.startsWith('img:') ||
      selectedLayer.startsWith('shape:');
    const canRemove = Boolean(selectedLayer && selectedLayer !== 'photo');

    hudHost.innerHTML = `
      <span class="px-hud-pill">
        ${iconHtml(selectedLayer ? 'move' : 'mouse-pointer-click', 'hp-icon hp-icon-sm')}
        <span>${escapeHtml(label)}</span>
      </span>

      <div class="px-hud-quick">
        ${
          canEdit
            ? `<button type="button" class="px-hud-mini-btn" data-px-hud="edit">${iconHtml(
                'pen-line',
                'hp-icon hp-icon-sm'
              )}<span>تعديل</span></button>`
            : ''
        }
        ${
          canDup
            ? `<button type="button" class="px-hud-mini-btn" data-px-hud="dup" title="تكرار">${iconHtml(
                'copy',
                'hp-icon hp-icon-sm'
              )}</button>`
            : ''
        }
        ${
          selectedLayer
            ? `<button type="button" class="px-hud-mini-btn" data-px-hud="center" title="توسيط بالمنتصف">${iconHtml(
                'crosshair',
                'hp-icon hp-icon-sm'
              )}</button>`
            : ''
        }
        ${
          canRemove
            ? `<button type="button" class="px-hud-mini-btn is-danger" data-px-hud="remove" title="حذف أو إخفاء">${iconHtml(
                'trash-2',
                'hp-icon hp-icon-sm'
              )}</button>`
            : ''
        }
      </div>
    `;
    renderIcons(hudHost);
  };

  const selectLayerAndSync = (nextKey, { switchCategory = false } = {}) => {
    selectedLayer = nextKey || '';
    if (switchCategory && selectedLayer) {
      if (isTextLikeLayer(selectedLayer)) {
        activeCat = 'text';
      } else if (isElementLikeLayer(selectedLayer)) {
        activeCat = 'elements';
      } else if (selectedLayer === 'photo') {
        activeCat = 'fx';
      }
      renderCatBarUI();
      renderToolsStripUI();
    }
    renderHudUI();
    if (activeTool) renderPropTrayUI();
    if (layersDrawerOpen) renderLayersDrawerUI();
    scheduleCanvasRedraw();
  };

  // التعرّف الدقيق على العنصر الملموس عبر مناطق HitBoxes الحقيقية
  const hitTestPointPct = (nx, ny) => {
    for (let i = latestHitBoxes.length - 1; i >= 0; i -= 1) {
      const box = latestHitBoxes[i];
      if (isLayerLocked(box.key)) continue;

      const pad = 2.4;
      let px = nx;
      let py = ny;
      if (box.rotation) {
        const rad = (-box.rotation * Math.PI) / 180;
        const dx = nx - box.cxPct;
        const dy = ny - box.cyPct;
        px = box.cxPct + dx * Math.cos(rad) - dy * Math.sin(rad);
        py = box.cyPct + dx * Math.sin(rad) + dy * Math.cos(rad);
      }

      if (
        px >= box.xPct - pad &&
        px <= box.xPct + box.wPct + pad &&
        py >= box.yPct - pad &&
        py <= box.yPct + box.hPct + pad
      ) {
        return box.key;
      }
    }
    return '';
  };

  const bindCanvasGestures = () => {
    const frame = container.querySelector('#px-canvas-frame');
    if (!(frame instanceof HTMLElement)) return () => {};

    const pointers = new Map();
    let session = null;
    let lastTapTime = 0;
    let lastTapKey = '';

    const getPinchMetrics = () => {
      const pts = Array.from(pointers.values());
      if (pts.length < 2) return { dist: 0, angle: 0 };
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      return {
        dist: Math.hypot(dx, dy),
        angle: (Math.atan2(dy, dx) * 180) / Math.PI,
      };
    };

    const setCoordsHud = (text, visible) => {
      const hud = container.querySelector('[data-px-coords]');
      if (!hud) return;
      if (text) hud.textContent = text;
      hud.classList.toggle('is-visible', Boolean(visible));
    };

    const setSnapGuides = (snapX, snapY) => {
      const vLine = container.querySelector('[data-px-guide-v]');
      const hLine = container.querySelector('[data-px-guide-h]');
      if (vLine) vLine.classList.toggle('is-snapped', Boolean(snapX));
      if (hLine) hLine.classList.toggle('is-snapped', Boolean(snapY));
    };

    const onPointerDown = (ev) => {
      if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
      ev.preventDefault();
      try {
        frame.setPointerCapture(ev.pointerId);
      } catch {
        // تجاهل
      }

      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const rect = frame.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      if (pointers.size === 1) {
        const nx = clamp(((ev.clientX - rect.left) / rect.width) * 100, 0, 100);
        const ny = clamp(((ev.clientY - rect.top) / rect.height) * 100, 0, 100);
        const hitKey = hitTestPointPct(nx, ny);

        let targetKey = hitKey;
        if (!targetKey) {
          if (photoSrc && editorState.photoFrame !== 'none' && !editorState.photoLocked) {
            targetKey = 'photo';
          } else {
            // نقرة في الفراغ تلغي إطار التحديد لرؤية التصميم نقياً
            if (selectedLayer) {
              selectLayerAndSync('');
            }
            session = null;
            return;
          }
        }

        if (targetKey !== selectedLayer) {
          selectLayerAndSync(targetKey, { switchCategory: targetKey !== 'photo' });
        }

        const startCoords = getLayerCoords(targetKey);
        session = {
          mode: 'drag',
          key: targetKey,
          rect,
          startClientX: ev.clientX,
          startClientY: ev.clientY,
          startX: startCoords.x,
          startY: startCoords.y,
          moved: false,
        };
        frame.classList.add('is-dragging');
      } else if (pointers.size === 2) {
        const keyForPinch = selectedLayer || (photoSrc ? 'photo' : '');
        if (!keyForPinch || isLayerLocked(keyForPinch)) return;
        const m = getPinchMetrics();
        const cur = getLayerScaleAndRot(keyForPinch);
        session = {
          mode: 'pinch',
          key: keyForPinch,
          initDist: Math.max(12, m.dist),
          initAngle: m.angle,
          initSize: cur.size,
          initHSize: cur.hSize ?? null,
          initRot: cur.rot,
          moved: false,
        };
        frame.classList.add('is-dragging');
      }
    };

    const onPointerMove = (ev) => {
      if (!pointers.has(ev.pointerId) || !session) return;
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

      if (session.mode === 'pinch' && pointers.size >= 2) {
        const m = getPinchMetrics();
        const ratio = m.dist / session.initDist;
        const deltaAngle = m.angle - session.initAngle;
        session.moved = true;
        const label = setLayerScaleAndRot(
          session.key,
          session.initSize * ratio,
          session.initRot + deltaAngle,
          session.initHSize,
          ratio
        );
        setCoordsHud(label, true);
        scheduleCanvasRedraw();
        return;
      }

      if (session.mode === 'drag' && pointers.size === 1) {
        const dxPx = ev.clientX - session.startClientX;
        const dyPx = ev.clientY - session.startClientY;
        if (!session.moved && Math.hypot(dxPx, dyPx) < 4) return;
        session.moved = true;

        const dxPct = (dxPx / session.rect.width) * 100;
        const dyPct = (dyPx / session.rect.height) * 100;
        const mult = session.key === 'photo' ? 1.5 : 1;

        const applied = setLayerCoords(
          session.key,
          session.startX + dxPct * mult,
          session.startY + dyPct * mult
        );
        setSnapGuides(applied.snapX, applied.snapY);
        setCoordsHud(`X:${applied.x}%  Y:${applied.y}%`, true);
        scheduleCanvasRedraw();
      }
    };

    const finishPointer = (ev) => {
      pointers.delete(ev.pointerId);
      if (pointers.size === 0) {
        frame.classList.remove('is-dragging');
        setSnapGuides(false, false);
        setCoordsHud('', false);

        if (session) {
          if (session.moved) {
            pushHistoryNow();
            if (activeTool) renderPropTrayUI();
          } else if (session.mode === 'drag' && isTextLikeLayer(session.key)) {
            // كشف النقر المزدوج لتعديل النص مباشرة (أسلوب PixelLab الأصيل)
            const now = Date.now();
            if (lastTapKey === session.key && now - lastTapTime < 340) {
              lastTapTime = 0;
              lastTapKey = '';
              openSheet('edit-text');
            } else {
              lastTapTime = now;
              lastTapKey = session.key;
            }
          }
        }
        session = null;
      }
    };

    frame.addEventListener('pointerdown', onPointerDown);
    frame.addEventListener('pointermove', onPointerMove);
    frame.addEventListener('pointerup', finishPointer);
    frame.addEventListener('pointercancel', finishPointer);

    return () => {
      frame.removeEventListener('pointerdown', onPointerDown);
      frame.removeEventListener('pointermove', onPointerMove);
      frame.removeEventListener('pointerup', finishPointer);
      frame.removeEventListener('pointercancel', finishPointer);
    };
  };

  // ===========================================================================
  // 6. شريط الفئات الخمس السفلية + شريط الأدوات الأفقي (يمين ويسار)
  // ===========================================================================

  const getToolsForActiveCategory = () => {
    if (activeCat === 'templates') {
      return [
        { id: 'tpl-list', label: 'القوالب', icon: 'layout-template', accent: true },
        { id: 'tpl-size', label: 'المقاس', icon: 'maximize-2' },
        { id: 'act-pull-news', label: 'سحب خبر', icon: 'newspaper', action: true },
        { id: 'act-projects', label: 'مشاريعي', icon: 'folder-open', action: true },
        { id: 'act-json', label: 'قوالب JSON', icon: 'code-2', action: true },
        { id: 'act-pin-tpl', label: 'تثبيت قالب', icon: 'pin', action: true },
        { id: 'act-reset-tpl', label: 'إعادة ضبط', icon: 'rotate-ccw', action: true },
      ];
    }

    if (activeCat === 'text') {
      return [
        { id: 'act-add-text', label: 'نص جديد', icon: 'plus', accent: true, action: true },
        { id: 'act-edit-text', label: 'تعديل النص', icon: 'pen-line', action: true },
        { id: 'txt-size', label: 'الحجم', icon: 'a-large-small' },
        { id: 'txt-font', label: 'الخط', icon: 'type' },
        { id: 'txt-color', label: 'اللون', icon: 'palette' },
        { id: 'txt-bg', label: 'خلفية نص', icon: 'highlighter' },
        { id: 'txt-stroke', label: 'حدود', icon: 'square-dashed' },
        { id: 'txt-shadow', label: 'الظل', icon: 'sun' },
        { id: 'txt-align', label: 'المحاذاة', icon: 'align-center' },
        { id: 'txt-rotate', label: 'تدوير', icon: 'rotate-cw' },
        { id: 'pos-nudge', label: 'تحريك دقيق', icon: 'move' },
        { id: 'layer-opacity', label: 'الشفافية', icon: 'droplet' },
        { id: 'badge-ctrl', label: 'شارة عاجل', icon: 'zap' },
        { id: 'act-dup-layer', label: 'نسخ', icon: 'copy', action: true },
        { id: 'act-del-layer', label: 'حذف', icon: 'trash-2', action: true },
      ];
    }

    if (activeCat === 'elements') {
      return [
        { id: 'act-add-img', label: 'صورة مفرغة', icon: 'image-plus', accent: true, action: true },
        { id: 'act-pick-logo', label: 'شعار الموقع', icon: 'shield', accent: true, action: true },
        { id: 'el-shapes', label: 'أشكال', icon: 'shapes' },
        { id: 'el-size', label: 'الحجم', icon: 'scaling' },
        { id: 'el-style', label: 'إطار / مفرغ', icon: 'frame' },
        { id: 'el-color', label: 'لون وحدود', icon: 'palette' },
        { id: 'el-rotate', label: 'تدوير وقلب', icon: 'rotate-cw' },
        { id: 'el-shadow', label: 'ظل', icon: 'sun' },
        { id: 'pos-nudge', label: 'تحريك دقيق', icon: 'move' },
        { id: 'layer-opacity', label: 'الشفافية', icon: 'droplet' },
        { id: 'act-dup-layer', label: 'نسخ', icon: 'copy', action: true },
        { id: 'act-del-layer', label: 'حذف', icon: 'trash-2', action: true },
      ];
    }

    if (activeCat === 'bg') {
      return [
        { id: 'act-transparent', label: 'خلفية شفافة', icon: 'grid', accent: editorState.bgTransparent, action: true },
        { id: 'bg-color', label: 'ألوان وتدرّج', icon: 'palette' },
        { id: 'tpl-size', label: 'أبعاد الصورة', icon: 'maximize-2' },
        { id: 'act-pick-photo', label: 'صورة خلفية', icon: 'image', action: true },
        { id: 'bg-frame', label: 'إطار الصورة', icon: 'layout-panel-top' },
        { id: 'bg-overlay', label: 'تعتيم النص', icon: 'contrast' },
        { id: 'bg-brand', label: 'شريط الهوية', icon: 'award' },
      ];
    }

    // fx (الفلاتر ومعالجة الصورة)
    return [
      { id: 'fx-presets', label: 'فلاتر جاهزة', icon: 'wand-2', accent: true },
      { id: 'fx-light', label: 'إضاءة وتباين', icon: 'sun-medium' },
      { id: 'fx-color', label: 'تشبّع ودفء', icon: 'droplets' },
      { id: 'fx-vignette', label: 'حواف وضباب', icon: 'aperture' },
      { id: 'fx-photo-pos', label: 'زوم وتدوير', icon: 'crop' },
      { id: 'act-reset-fx', label: 'تصفير الكل', icon: 'rotate-ccw', action: true },
    ];
  };

  const renderCatBarUI = () => {
    container.querySelectorAll('[data-px-cat]').forEach((btn) => {
      const id = btn.getAttribute('data-px-cat');
      const act = id === activeCat;
      btn.classList.toggle('is-active', act);
      btn.setAttribute('aria-selected', act ? 'true' : 'false');
    });
  };

  const renderToolsStripUI = () => {
    const strip = container.querySelector('[data-px-tools-strip]');
    if (!strip) return;

    const tools = getToolsForActiveCategory();
    strip.innerHTML = tools
      .map((t) => {
        const isActive = !t.action && activeTool === t.id;
        return `
          <button
            type="button"
            class="px-tool-btn ${isActive ? 'is-active' : t.accent ? 'is-accent' : ''}"
            data-px-tool="${escapeAttr(t.id)}"
            data-px-tool-type="${t.action ? 'action' : 'tray'}"
          >
            ${iconHtml(t.icon, 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(t.label)}</span>
          </button>
        `;
      })
      .join('');
    renderIcons(strip);
  };

  // ===========================================================================
  // 7. درج الخصائص المدمج مباشرة أسفل الصورة (دون حجبها أبداً)
  // ===========================================================================

  const buildTrayHeader = (title, icon, extraBtns = '') => `
    <div class="px-prop-head">
      <span class="px-prop-title">
        ${iconHtml(icon, 'hp-icon hp-icon-sm')}
        <span>${escapeHtml(title)}</span>
      </span>
      <div class="px-prop-head-actions">
        ${extraBtns}
        <button type="button" class="px-prop-mini-btn is-done" data-px-tray-close>
          ${iconHtml('check', 'hp-icon hp-icon-sm')}
          <span>تم</span>
        </button>
      </div>
    </div>
  `;

  const renderPropTrayUI = () => {
    const tray = container.querySelector('[data-px-prop-tray]');
    if (!tray) return;

    if (!activeTool) {
      tray.hidden = true;
      tray.innerHTML = '';
      window.requestAnimationFrame(fitCanvasToStage);
      return;
    }

    const st = editorState;
    const activeExtraTitle = selectedLayer.startsWith('extra:')
      ? findExtraTitle(selectedLayer.slice(6))
      : null;
    const activeExtraImg = selectedLayer.startsWith('img:')
      ? findExtraImage(selectedLayer.slice(4))
      : null;
    const activeExtraShape = selectedLayer.startsWith('shape:')
      ? findExtraShape(selectedLayer.slice(6))
      : null;

    let html = '';

    // 1) القوالب الجاهزة
    if (activeTool === 'tpl-list') {
      const results = templateSearchIndex.search(templateQuery);
      html = `
        ${buildTrayHeader(
          'اختر قالباً جاهزاً',
          'layout-template',
          `<input type="search" id="px-tpl-search" class="px-input" style="width:138px;height:26px;padding:2px 8px;font-size:0.74rem;border-radius:8px;" value="${escapeAttr(
            templateQuery
          )}" placeholder="بحث ذكي...">`
        )}
        <div class="px-h-rail">
          ${results
            .map((tpl) => {
              const sel = !jsonPreviewTemplate && tpl.id === selectedTemplateId;
              const gA = tpl.thumbGradient?.[0] || '#d91b3e';
              const gB = tpl.thumbGradient?.[1] || '#7a0920';
              return `
                <button type="button" class="px-tpl-mini ${
                  sel ? 'is-selected' : ''
                }" data-px-select-tpl="${escapeAttr(tpl.id)}">
                  <span class="px-tpl-mini-box" style="background:linear-gradient(140deg,${escapeAttr(
                    gA
                  )},${escapeAttr(gB)});">${escapeHtml(tpl.category || 'قالب')}</span>
                  <span class="px-tpl-mini-name">${escapeHtml(tpl.name)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      `;
    }

    // 2) أبعاد ومقاسات التصميم
    else if (activeTool === 'tpl-size') {
      html = `
        ${buildTrayHeader(`أبعاد التصميم (${st.canvasWidth}×${st.canvasHeight})`, 'maximize-2')}
        <div class="px-h-rail">
          ${CANVAS_SIZE_PRESETS.map((sz) => {
            const cur = st.canvasWidth === sz.width && st.canvasHeight === sz.height;
            return `<button type="button" class="px-chip ${
              cur ? 'is-active' : ''
            }" data-px-size="${sz.width}x${sz.height}">${escapeHtml(sz.label)}</button>`;
          }).join('')}
        </div>
      `;
    }

    // 3) حجم النص أو الشارة
    else if (activeTool === 'txt-size') {
      const isBadge = selectedLayer === 'badge';
      const val = isBadge
        ? st.badgeScale
        : activeExtraTitle
        ? activeExtraTitle.fontSize
        : st.fontSize;
      const min = isBadge ? 55 : 16;
      const max = isBadge ? 165 : 120;
      const suffix = isBadge ? '%' : 'px';

      html = `
        ${buildTrayHeader(`حجم ${getLayerLabel()}`, 'a-large-small')}
        <div class="px-slider-row">
          <button type="button" class="px-step-btn" data-px-step="size:-2">-</button>
          <input type="range" class="px-slider" data-px-slider="active-size" min="${min}" max="${max}" value="${val}">
          <button type="button" class="px-step-btn" data-px-step="size:2">+</button>
          <span class="px-slider-val" data-px-val="active-size">${val}${suffix}</span>
        </div>
      `;
    }

    // 4) الخط العربي
    else if (activeTool === 'txt-font') {
      const fonts = getAvailableTemplateFonts();
      const curFont = activeExtraTitle ? activeExtraTitle.fontFamily : st.fontFamily;
      html = `
        ${buildTrayHeader('اختيار الخط العربي', 'type')}
        <div class="px-h-rail">
          ${fonts
            .map(
              (f) => `
                <button type="button" class="px-chip ${
                  f.id === curFont ? 'is-active' : ''
                }" style="font-family:${escapeAttr(f.family)};" data-px-set-font="${escapeAttr(
                f.id
              )}">${escapeHtml(f.label)}</button>
              `
            )
            .join('')}
        </div>
      `;
    }

    // 5) لون النص أو الشارة
    else if (activeTool === 'txt-color') {
      const curColor =
        selectedLayer === 'badge'
          ? st.accentColor
          : activeExtraTitle
          ? activeExtraTitle.color
          : st.textColor;
      html = `
        ${buildTrayHeader(`لون ${getLayerLabel()}`, 'palette')}
        <div class="px-h-rail">
          ${COLOR_SWATCHES.map(
            (hex) => `
              <button type="button" class="px-swatch ${
                curColor === hex ? 'is-active' : ''
              }" style="background:${hex};" data-px-set-color="${hex}"></button>
            `
          ).join('')}
          <input type="color" class="px-color-picker" data-px-color-input="active-text" value="${escapeAttr(
            curColor
          )}">
        </div>
      `;
    }

    // 6) خلفية خلف النص (كبسولة ملونة)
    else if (activeTool === 'txt-bg') {
      const curBg = activeExtraTitle ? activeExtraTitle.bgColor : st.headlineBgColor;
      html = `
        ${buildTrayHeader('خلفية خلف النص', 'highlighter')}
        <div class="px-h-rail">
          ${PILL_BG_SWATCHES.map(
            (p) => `
              <button type="button" class="px-swatch ${p.id === 'none' ? 'is-none' : ''} ${
              curBg === p.id ? 'is-active' : ''
            }" style="${p.css ? `background:${p.css};` : ''}" data-px-set-txtbg="${escapeAttr(
              p.id
            )}"></button>
            `
          ).join('')}
          ${
            !activeExtraTitle && selectedLayer !== 'badge'
              ? `<button type="button" class="px-chip ${
                  st.showAccentBar ? 'is-active' : ''
                }" data-px-toggle="showAccentBar">شريط جانبي</button>`
              : ''
          }
        </div>
      `;
    }

    // 7) حدود النص (Stroke)
    else if (activeTool === 'txt-stroke') {
      const sw = activeExtraTitle ? activeExtraTitle.strokeWidth : st.headlineStroke;
      const sc = activeExtraTitle ? activeExtraTitle.strokeColor : st.headlineStrokeColor;
      html = `
        ${buildTrayHeader('حدود الحروف (Stroke)', 'square-dashed')}
        <div class="px-slider-row">
          <span class="px-slider-lbl">السماكة</span>
          <input type="range" class="px-slider" data-px-slider="txt-stroke" min="0" max="10" step="0.5" value="${sw}">
          <span class="px-slider-val" data-px-val="txt-stroke">${sw}</span>
        </div>
        <div class="px-h-rail">
          ${COLOR_SWATCHES.slice(0, 6)
            .map(
              (hex) =>
                `<button type="button" class="px-swatch ${
                  sc === hex ? 'is-active' : ''
                }" style="background:${hex};" data-px-set-stroke-color="${hex}"></button>`
            )
            .join('')}
        </div>
      `;
    }

    // 8) الظل (Text / Element Shadow)
    else if (activeTool === 'txt-shadow' || activeTool === 'el-shadow') {
      const blurVal = activeExtraTitle
        ? activeExtraTitle.shadowBlur
        : activeExtraImg
        ? activeExtraImg.shadowBlur
        : selectedLayer === 'logo'
        ? st.logoShadowBlur
        : st.headlineShadowBlur;

      html = `
        ${buildTrayHeader('الظل والتجسيم', 'sun')}
        <div class="px-slider-row">
          <span class="px-slider-lbl">نعومة الظل</span>
          <input type="range" class="px-slider" data-px-slider="active-shadow" min="0" max="36" value="${blurVal}">
          <span class="px-slider-val" data-px-val="active-shadow">${blurVal}</span>
        </div>
      `;
    }

    // 9) المحاذاة وتباعد الأسطر
    else if (activeTool === 'txt-align') {
      const curAlign = activeExtraTitle ? activeExtraTitle.align : st.textAlign;
      const lh = activeExtraTitle ? activeExtraTitle.lineHeight : st.headlineLineHeight;
      html = `
        ${buildTrayHeader('المحاذاة وتباعد الأسطر', 'align-center')}
        <div class="px-nudge-row">
          <div class="px-nudge-pad">
            ${[
              { id: 'right', icon: 'align-right', label: 'يمين' },
              { id: 'center', icon: 'align-center', label: 'وسط' },
              { id: 'left', icon: 'align-left', label: 'يسار' },
            ]
              .map(
                (a) =>
                  `<button type="button" class="px-chip ${
                    curAlign === a.id ? 'is-active' : ''
                  }" data-px-align="${a.id}">${iconHtml(a.icon, 'hp-icon hp-icon-sm')}<span>${
                    a.label
                  }</span></button>`
              )
              .join('')}
          </div>
        </div>
        <div class="px-slider-row">
          <span class="px-slider-lbl">الأسطر</span>
          <input type="range" class="px-slider" data-px-slider="txt-lh" min="1.05" max="1.95" step="0.05" value="${lh}">
          <span class="px-slider-val" data-px-val="txt-lh">${lh}</span>
        </div>
      `;
    }

    // 10) التدوير (والقلب للعناصر)
    else if (activeTool === 'txt-rotate' || activeTool === 'el-rotate') {
      const cur = getLayerScaleAndRot(selectedLayer || 'headline');
      html = `
        ${buildTrayHeader(
          `تدوير ${getLayerLabel()}`,
          'rotate-cw',
          `<button type="button" class="px-prop-mini-btn" data-px-reset-rot>0°</button>`
        )}
        <div class="px-slider-row">
          <button type="button" class="px-step-btn" data-px-step="rot:-5">-</button>
          <input type="range" class="px-slider" data-px-slider="active-rot" min="-180" max="180" value="${cur.rot}">
          <button type="button" class="px-step-btn" data-px-step="rot:5">+</button>
          <span class="px-slider-val" data-px-val="active-rot">${cur.rot}°</span>
        </div>
        ${
          activeExtraImg
            ? `
              <div class="px-h-rail">
                <button type="button" class="px-chip ${
                  activeExtraImg.flipX ? 'is-active' : ''
                }" data-px-flip-img="x">${iconHtml(
                'flip-horizontal-2',
                'hp-icon hp-icon-sm'
              )}<span>قلب أفقي</span></button>
                <button type="button" class="px-chip ${
                  activeExtraImg.flipY ? 'is-active' : ''
                }" data-px-flip-img="y">${iconHtml(
                'flip-vertical-2',
                'hp-icon hp-icon-sm'
              )}<span>قلب عمودي</span></button>
              </div>
            `
            : ''
        }
      `;
    }

    // 11) التحريك الدقيق والتوسيط النسبي (PixelLab Position & Relative Position)
    else if (activeTool === 'pos-nudge') {
      html = `
        ${buildTrayHeader(`تحريك وتوسيط: ${getLayerLabel()}`, 'move')}
        <div class="px-nudge-row">
          <div class="px-nudge-pad">
            <button type="button" class="px-step-btn" data-px-nudge="0:-2" aria-label="أعلى">${iconHtml(
              'arrow-up',
              'hp-icon hp-icon-sm'
            )}</button>
            <button type="button" class="px-step-btn" data-px-nudge="0:2" aria-label="أسفل">${iconHtml(
              'arrow-down',
              'hp-icon hp-icon-sm'
            )}</button>
            <button type="button" class="px-step-btn" data-px-nudge="2:0" aria-label="يمين">${iconHtml(
              'arrow-right',
              'hp-icon hp-icon-sm'
            )}</button>
            <button type="button" class="px-step-btn" data-px-nudge="-2:0" aria-label="يسار">${iconHtml(
              'arrow-left',
              'hp-icon hp-icon-sm'
            )}</button>
          </div>
          <div class="px-nudge-pad">
            <button type="button" class="px-chip" data-px-center-axis="x">توسيط أفقي</button>
            <button type="button" class="px-chip" data-px-center-axis="y">توسيط عمودي</button>
            <button type="button" class="px-chip is-active" data-px-center-axis="both">المنتصف</button>
          </div>
        </div>
      `;
    }

    // 12) شفافية الطبقة النشطة
    else if (activeTool === 'layer-opacity') {
      let op = 100;
      if (selectedLayer === 'headline') op = st.headlineOpacity ?? 100;
      else if (selectedLayer === 'badge') op = st.badgeOpacity ?? 100;
      else if (selectedLayer === 'logo') op = st.logoOpacity ?? 100;
      else if (activeExtraTitle) op = activeExtraTitle.opacity ?? 100;
      else if (activeExtraImg) op = activeExtraImg.opacity ?? 100;
      else if (activeExtraShape) op = activeExtraShape.opacity ?? 92;

      html = `
        ${buildTrayHeader(`شفافية ${getLayerLabel()}`, 'droplet')}
        <div class="px-slider-row">
          <span class="px-slider-lbl">الوضوح</span>
          <input type="range" class="px-slider" data-px-slider="active-opacity" min="10" max="100" value="${op}">
          <span class="px-slider-val" data-px-val="active-opacity">${op}%</span>
        </div>
      `;
    }

    // 13) تخصيص شارة عاجل
    else if (activeTool === 'badge-ctrl') {
      html = `
        ${buildTrayHeader(
          'شارة الخبر (عاجل / تصريح)',
          'zap',
          `<button type="button" class="px-prop-mini-btn" data-px-toggle="showBadge">${
            st.showBadge ? 'إخفاء' : 'إظهار'
          }</button>`
        )}
        <div class="px-h-rail">
          <button type="button" class="px-chip" data-px-edit-badge>تعديل النص</button>
          ${[
            { id: 'breaking', label: 'طراز عاجل فخم' },
            { id: 'editorial', label: 'طراز تحريري' },
            { id: 'auto', label: 'تلقائي' },
          ]
            .map(
              (b) =>
                `<button type="button" class="px-chip ${
                  st.badgeStyle === b.id ? 'is-active' : ''
                }" data-px-badge-style="${b.id}">${b.label}</button>`
            )
            .join('')}
        </div>
        <div class="px-slider-row">
          <span class="px-slider-lbl">الحجم</span>
          <input type="range" class="px-slider" data-px-slider="badgeScale" min="55" max="165" value="${st.badgeScale}">
          <span class="px-slider-val" data-px-val="badgeScale">${st.badgeScale}%</span>
        </div>
      `;
    }

    // 14) إضافة أشكال هندسية (PixelLab Shapes)
    else if (activeTool === 'el-shapes') {
      html = `
        ${buildTrayHeader('إضافة شكل هندسي للوحة', 'shapes')}
        <div class="px-h-rail">
          <button type="button" class="px-chip is-active" data-px-add-shape="rect">مربع / مستطيل</button>
          <button type="button" class="px-chip" data-px-add-shape="pill">كبسولة شريطية</button>
          <button type="button" class="px-chip" data-px-add-shape="circle">دائرة</button>
          <button type="button" class="px-chip" data-px-add-shape="line">خط فاصل</button>
        </div>
      `;
    }

    // 15) حجم العنصر (الشعار / الصورة المفرغة / الشكل)
    else if (activeTool === 'el-size') {
      if (activeExtraShape) {
        html = `
          ${buildTrayHeader('أبعاد الشكل الهندسي', 'scaling')}
          <div class="px-slider-row">
            <span class="px-slider-lbl">العرض</span>
            <input type="range" class="px-slider" data-px-slider="shape-w" min="4" max="100" value="${activeExtraShape.widthPercent}">
            <span class="px-slider-val" data-px-val="shape-w">${activeExtraShape.widthPercent}%</span>
          </div>
          <div class="px-slider-row">
            <span class="px-slider-lbl">الارتفاع</span>
            <input type="range" class="px-slider" data-px-slider="shape-h" min="1" max="100" value="${activeExtraShape.heightPercent}">
            <span class="px-slider-val" data-px-val="shape-h">${activeExtraShape.heightPercent}%</span>
          </div>
        `;
      } else {
        const isImg = Boolean(activeExtraImg);
        const val = isImg ? activeExtraImg.size : st.logoSize;
        const max = isImg ? 820 : 460;
        html = `
          ${buildTrayHeader(`حجم ${isImg ? activeExtraImg.label : 'شعار الموقع'}`, 'scaling')}
          <div class="px-slider-row">
            <button type="button" class="px-step-btn" data-px-step="size:-10">-</button>
            <input type="range" class="px-slider" data-px-slider="el-size" min="44" max="${max}" value="${val}">
            <button type="button" class="px-step-btn" data-px-step="size:10">+</button>
            <span class="px-slider-val" data-px-val="el-size">${val}px</span>
          </div>
        `;
      }
    }

    // 16) إطار العنصر أو جعله مفرغاً PNG شفافاً
    else if (activeTool === 'el-style') {
      if (activeExtraShape) {
        html = `
          ${buildTrayHeader('استدارة زوايا الشكل', 'frame')}
          <div class="px-slider-row">
            <span class="px-slider-lbl">الزوايا</span>
            <input type="range" class="px-slider" data-px-slider="shape-rad" min="0" max="120" value="${activeExtraShape.radius}">
            <span class="px-slider-val" data-px-val="shape-rad">${activeExtraShape.radius}</span>
          </div>
        `;
      } else {
        const curShape = activeExtraImg ? activeExtraImg.shape : st.logoShape;
        html = `
          ${buildTrayHeader('نمط العرض (مفرغ شفاف أو بإطار)', 'frame')}
          <div class="px-h-rail">
            <button type="button" class="px-chip ${
              curShape === 'none' ? 'is-active' : ''
            }" data-px-el-shape="none">مفرغ شفاف (بدون خلفية)</button>
            <button type="button" class="px-chip ${
              curShape === 'rounded' ? 'is-active' : ''
            }" data-px-el-shape="rounded">إطار منحني</button>
            <button type="button" class="px-chip ${
              curShape === 'circle' ? 'is-active' : ''
            }" data-px-el-shape="circle">دائري</button>
          </div>
        `;
      }
    }

    // 17) لون وحدود الشكل أو الصورة
    else if (activeTool === 'el-color') {
      const curColor = activeExtraShape
        ? activeExtraShape.fillColor
        : activeExtraImg
        ? activeExtraImg.borderColor
        : st.accentColor;
      const bw = activeExtraShape
        ? activeExtraShape.strokeWidth
        : activeExtraImg
        ? activeExtraImg.borderWidth
        : 0;
      html = `
        ${buildTrayHeader('اللون والحدود', 'palette')}
        <div class="px-h-rail">
          ${COLOR_SWATCHES.map(
            (hex) =>
              `<button type="button" class="px-swatch ${
                curColor === hex ? 'is-active' : ''
              }" style="background:${hex};" data-px-set-elcolor="${hex}"></button>`
          ).join('')}
          <input type="color" class="px-color-picker" data-px-color-input="active-el" value="${escapeAttr(
            curColor
          )}">
        </div>
        <div class="px-slider-row">
          <span class="px-slider-lbl">الإطار</span>
          <input type="range" class="px-slider" data-px-slider="el-border" min="0" max="16" value="${bw}">
          <span class="px-slider-val" data-px-val="el-border">${bw}px</span>
        </div>
      `;
    }

    // 18) ألوان وتدرّج الخلفية
    else if (activeTool === 'bg-color') {
      html = `
        ${buildTrayHeader('ألوان وتدرّج الخلفية', 'palette')}
        <div class="px-h-rail">
          ${BG_GRADIENT_PRESETS.map(
            (g, idx) => `
              <button type="button" class="px-chip" data-px-bg-preset="${idx}">
                <span style="width:12px;height:12px;border-radius:50%;background:linear-gradient(135deg,${g.start},${g.end});border:1px solid rgba(0,0,0,0.2);"></span>
                <span>${escapeHtml(g.label)}</span>
              </button>
            `
          ).join('')}
          <input type="color" class="px-color-picker" data-px-color-input="bgColorStart" value="${escapeAttr(
            st.bgColorStart
          )}" title="لون أول">
          <input type="color" class="px-color-picker" data-px-color-input="bgColorEnd" value="${escapeAttr(
            st.bgColorEnd
          )}" title="لون ثاني">
        </div>
      `;
    }

    // 19) إطار الصورة الخلفية
    else if (activeTool === 'bg-frame') {
      html = `
        ${buildTrayHeader('شكل إطار الصورة الخلفية', 'layout-panel-top')}
        <div class="px-h-rail">
          ${[
            { id: 'full', label: 'ملء اللوحة' },
            { id: 'top-card', label: 'بطاقة علوية' },
            { id: 'framed', label: 'إطار منحني' },
            { id: 'circle', label: 'دائري' },
            { id: 'none', label: 'إخفاء الصورة' },
          ]
            .map(
              (f) =>
                `<button type="button" class="px-chip ${
                  st.photoFrame === f.id ? 'is-active' : ''
                }" data-px-photo-frame="${f.id}">${f.label}</button>`
            )
            .join('')}
        </div>
      `;
    }

    // 20) تعتيم الخلفية لوضوح النصوص
    else if (activeTool === 'bg-overlay') {
      html = `
        ${buildTrayHeader('طبقة التعتيم لوضوح النصوص', 'contrast')}
        <div class="px-h-rail">
          ${[
            { id: 'bottom-gradient', label: 'تدرّج سفلي' },
            { id: 'top-bottom', label: 'علوي وسفلي' },
            { id: 'full-tint', label: 'شامل' },
            { id: 'none', label: 'بلا تعتيم' },
          ]
            .map(
              (ov) =>
                `<button type="button" class="px-chip ${
                  st.overlayStyle === ov.id ? 'is-active' : ''
                }" data-px-ov-style="${ov.id}">${ov.label}</button>`
            )
            .join('')}
        </div>
        <div class="px-slider-row">
          <span class="px-slider-lbl">القوة</span>
          <input type="range" class="px-slider" data-px-slider="overlayOpacity" min="0" max="95" value="${st.overlayOpacity}">
          <span class="px-slider-val" data-px-val="overlayOpacity">${st.overlayOpacity}%</span>
        </div>
      `;
    }

    // 21) شريط الهوية السفلي
    else if (activeTool === 'bg-brand') {
      html = `
        ${buildTrayHeader(
          'شريط الهوية السفلي',
          'award',
          `<button type="button" class="px-prop-mini-btn" data-px-toggle="showBrandBar">${
            st.showBrandBar ? 'إخفاء' : 'إظهار'
          }</button>`
        )}
        <div class="px-h-rail">
          ${[
            { id: 'strip', label: 'شريط عريض' },
            { id: 'pill', label: 'كبسولة وسطية' },
            { id: 'minimal', label: 'توقيع بسيط' },
          ]
            .map(
              (bs) =>
                `<button type="button" class="px-chip ${
                  st.brandBarStyle === bs.id ? 'is-active' : ''
                }" data-px-brand-style="${bs.id}">${bs.label}</button>`
            )
            .join('')}
        </div>
      `;
    }

    // 22) فلاتر الصور الجاهزة
    else if (activeTool === 'fx-presets') {
      html = `
        ${buildTrayHeader('فلاتر الصور السريعة', 'wand-2')}
        <div class="px-h-rail">
          ${PHOTO_FILTER_PRESETS.map(
            (pr) =>
              `<button type="button" class="px-chip ${
                st.photoFilterPreset === pr.id ? 'is-active' : ''
              }" data-px-filter="${escapeAttr(pr.id)}">${escapeHtml(pr.label)}</button>`
          ).join('')}
        </div>
      `;
    }

    // 23) إضاءة وتباين الصورة
    else if (activeTool === 'fx-light') {
      html = `
        ${buildTrayHeader('الإضاءة والتباين', 'sun-medium')}
        <div class="px-slider-row">
          <span class="px-slider-lbl">الإضاءة</span>
          <input type="range" class="px-slider" data-px-slider="photoBrightness" min="40" max="175" value="${st.photoBrightness}">
          <span class="px-slider-val" data-px-val="photoBrightness">${st.photoBrightness}%</span>
        </div>
        <div class="px-slider-row">
          <span class="px-slider-lbl">التباين</span>
          <input type="range" class="px-slider" data-px-slider="photoContrast" min="50" max="185" value="${st.photoContrast}">
          <span class="px-slider-val" data-px-val="photoContrast">${st.photoContrast}%</span>
        </div>
      `;
    }

    // 24) التشبّع والأبيض والأسود والدفء
    else if (activeTool === 'fx-color') {
      html = `
        ${buildTrayHeader('تشبّع الألوان والدفء', 'droplets')}
        <div class="px-slider-row">
          <span class="px-slider-lbl">التشبّع</span>
          <input type="range" class="px-slider" data-px-slider="photoSaturation" min="0" max="200" value="${st.photoSaturation}">
          <span class="px-slider-val" data-px-val="photoSaturation">${st.photoSaturation}%</span>
        </div>
        <div class="px-slider-row">
          <span class="px-slider-lbl">أبيض وأسود</span>
          <input type="range" class="px-slider" data-px-slider="photoGrayscale" min="0" max="100" value="${st.photoGrayscale}">
          <span class="px-slider-val" data-px-val="photoGrayscale">${st.photoGrayscale}%</span>
        </div>
      `;
    }

    // 25) التعتيم الجانبي والضبابية
    else if (activeTool === 'fx-vignette') {
      html = `
        ${buildTrayHeader('الحواف الداكنة والضبابية', 'aperture')}
        <div class="px-slider-row">
          <span class="px-slider-lbl">الحواف</span>
          <input type="range" class="px-slider" data-px-slider="photoVignette" min="0" max="85" value="${st.photoVignette}">
          <span class="px-slider-val" data-px-val="photoVignette">${st.photoVignette}%</span>
        </div>
        <div class="px-slider-row">
          <span class="px-slider-lbl">ضبابية</span>
          <input type="range" class="px-slider" data-px-slider="photoBlur" min="0" max="14" step="0.5" value="${st.photoBlur}">
          <span class="px-slider-val" data-px-val="photoBlur">${st.photoBlur}px</span>
        </div>
      `;
    }

    // 26) زوم وتدوير وقلب الصورة الخلفية
    else if (activeTool === 'fx-photo-pos') {
      html = `
        ${buildTrayHeader('تكبير وتدوير وقلب الصورة', 'crop')}
        <div class="px-slider-row">
          <span class="px-slider-lbl">التكبير</span>
          <input type="range" class="px-slider" data-px-slider="photoScale" min="60" max="260" value="${st.photoScale}">
          <span class="px-slider-val" data-px-val="photoScale">${st.photoScale}%</span>
        </div>
        <div class="px-h-rail">
          <button type="button" class="px-chip ${
            st.photoFlipX ? 'is-active' : ''
          }" data-px-toggle="photoFlipX">${iconHtml(
        'flip-horizontal-2',
        'hp-icon hp-icon-sm'
      )}<span>قلب أفقي</span></button>
          <button type="button" class="px-chip ${
            st.photoFlipY ? 'is-active' : ''
          }" data-px-toggle="photoFlipY">${iconHtml(
        'flip-vertical-2',
        'hp-icon hp-icon-sm'
      )}<span>قلب عمودي</span></button>
          <button type="button" class="px-chip" data-px-reset-photo-pos>توسيط الصورة</button>
        </div>
      `;
    }

    tray.hidden = !html;
    tray.innerHTML = html;
    renderIcons(tray);
    window.requestAnimationFrame(fitCanvasToStage);
  };

  // ===========================================================================
  // 8. درج الطبقات الجانبي الزجاجي (PixelLab Layers Manager)
  // ===========================================================================

  const renderLayersDrawerUI = () => {
    const backdrop = container.querySelector('[data-px-layers-backdrop]');
    if (!backdrop) return;

    backdrop.hidden = !layersDrawerOpen;
    if (!layersDrawerOpen) return;

    const rows = [];

    // الترتيب من الطبقة الأعلى بصرياً إلى الأسفل
    if (editorState.showLogo || editorState.logoSrc) {
      rows.push({
        key: 'logo',
        name: 'شعار الموقع المفرغ',
        sub: editorState.logoShape === 'none' ? 'مفرغ PNG' : 'داخل إطار',
        icon: 'shield',
        visible: Boolean(editorState.showLogo),
        locked: Boolean(editorState.logoLocked),
        deletable: false,
      });
    }

    for (let i = (editorState.extraTitles || []).length - 1; i >= 0; i -= 1) {
      const t = editorState.extraTitles[i];
      rows.push({
        key: `extra:${t.id}`,
        name: String(t.text || '').trim().slice(0, 26) || `نص إضافي ${i + 1}`,
        sub: `نص • ${t.fontSize}px`,
        icon: 'type',
        visible: t.visible !== false,
        locked: Boolean(t.locked),
        deletable: true,
      });
    }

    rows.push({
      key: 'headline',
      name: String(editorState.headlineText || '').trim().slice(0, 26) || 'العنوان الرئيسي',
      sub: `العنوان الأساسي • ${editorState.fontSize}px`,
      icon: 'heading',
      visible: editorState.showHeadline !== false,
      locked: Boolean(editorState.headlineLocked),
      deletable: false,
    });

    if (String(editorState.badgeText || '').trim()) {
      rows.push({
        key: 'badge',
        name: `الشارة: ${editorState.badgeText}`,
        sub: 'شارة الخبر',
        icon: 'zap',
        visible: editorState.showBadge !== false,
        locked: Boolean(editorState.badgeLocked),
        deletable: false,
      });
    }

    for (let i = (editorState.extraImages || []).length - 1; i >= 0; i -= 1) {
      const im = editorState.extraImages[i];
      rows.push({
        key: `img:${im.id}`,
        name: im.label || `صورة مفرغة ${i + 1}`,
        sub: im.shape === 'none' ? 'صورة مفرغة PNG' : 'صورة بإطار',
        icon: 'image',
        visible: im.visible !== false,
        locked: Boolean(im.locked),
        deletable: true,
      });
    }

    for (let i = (editorState.extraShapes || []).length - 1; i >= 0; i -= 1) {
      const sh = editorState.extraShapes[i];
      rows.push({
        key: `shape:${sh.id}`,
        name: sh.label || `شكل ${i + 1}`,
        sub: `شكل هندسي`,
        icon: 'shapes',
        visible: sh.visible !== false,
        locked: Boolean(sh.locked),
        deletable: true,
      });
    }

    if (photoSrc) {
      rows.push({
        key: 'photo',
        name: 'الصورة الخلفية',
        sub: editorState.photoFrame === 'none' ? 'مخفية' : 'خلفية القالب',
        icon: 'image',
        visible: editorState.photoFrame !== 'none',
        locked: Boolean(editorState.photoLocked),
        deletable: true,
      });
    }

    const listEl = backdrop.querySelector('[data-px-layers-list]');
    if (!listEl) return;

    listEl.innerHTML = rows
      .map(
        (r) => `
          <div class="px-layer-row ${selectedLayer === r.key ? 'is-selected' : ''} ${
          r.visible ? '' : 'is-hidden'
        }" data-px-layer-pick="${escapeAttr(r.key)}">
            <div class="px-layer-info">
              <span class="px-layer-icon">${iconHtml(r.icon, 'hp-icon hp-icon-sm')}</span>
              <div style="min-width:0;">
                <div class="px-layer-name">${escapeHtml(r.name)}</div>
                <div class="px-layer-sub">${escapeHtml(r.sub)}</div>
              </div>
            </div>
            <div class="px-layer-actions">
              <button type="button" class="px-layer-btn ${
                r.visible ? 'is-on' : ''
              }" data-px-layer-vis="${escapeAttr(r.key)}" title="${
          r.visible ? 'إخفاء' : 'إظهار'
        }">${iconHtml(r.visible ? 'eye' : 'eye-off', 'hp-icon hp-icon-sm')}</button>
              <button type="button" class="px-layer-btn ${
                r.locked ? 'is-on' : ''
              }" data-px-layer-lock="${escapeAttr(r.key)}" title="${
          r.locked ? 'فك القفل' : 'قفل التحريك'
        }">${iconHtml(r.locked ? 'lock' : 'unlock', 'hp-icon hp-icon-sm')}</button>
              ${
                r.deletable
                  ? `<button type="button" class="px-layer-btn is-danger" data-px-layer-del="${escapeAttr(
                      r.key
                    )}" title="حذف">${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>`
                  : ''
              }
            </div>
          </div>
        `
      )
      .join('');
    renderIcons(listEl);
  };

  // ===========================================================================
  // 9. النوافذ السفلية الزجاجية (إضافة + / حفظ وتصدير / تحرير النص / خبر / JSON)
  // ===========================================================================

  const openSheet = async (sheetName) => {
    activeSheet = sheetName || '';
    renderSheetUI();

    if (activeSheet === 'news' && !recentPostsCache && !isLoadingPosts) {
      isLoadingPosts = true;
      renderSheetUI();
      try {
        recentPostsCache = await listStudioPosts({ maxItems: 25 });
      } catch {
        recentPostsCache = [];
      } finally {
        isLoadingPosts = false;
        if (!disposed && activeSheet === 'news') renderSheetUI();
      }
    }
  };

  const renderSheetUI = () => {
    const backdrop = container.querySelector('[data-px-sheet-backdrop]');
    if (!backdrop) return;

    backdrop.hidden = !activeSheet;
    if (!activeSheet) {
      backdrop.innerHTML = '';
      return;
    }

    let title = '';
    let icon = 'sparkles';
    let body = '';

    if (activeSheet === 'add') {
      title = 'إضافة عنصر جديد إلى التصميم';
      icon = 'plus-circle';
      body = `
        <div class="px-sheet-grid">
          <button type="button" class="px-sheet-tile is-primary" data-px-sheet-op="add-text">
            ${iconHtml('type', 'hp-icon')}
            <span>نص جديد</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="add-png">
            ${iconHtml('image-plus', 'hp-icon')}
            <span>صورة / ملصق مفرغ (PNG)</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="pick-logo">
            ${iconHtml('shield', 'hp-icon')}
            <span>شعار الموقع المفرغ</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="add-shape">
            ${iconHtml('shapes', 'hp-icon')}
            <span>شكل هندسي / شريط</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="pick-bg-photo">
            ${iconHtml('image', 'hp-icon')}
            <span>صورة خلفية</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="pull-news">
            ${iconHtml('newspaper', 'hp-icon')}
            <span>سحب من خبر جاهز</span>
          </button>
        </div>
      `;
    } else if (activeSheet === 'export') {
      title = 'حفظ وتصدير التصميم بجودة عالية';
      icon = 'download';
      body = `
        <div class="px-sheet-grid">
          <button type="button" class="px-sheet-tile is-primary" data-px-sheet-op="download" ${
            isBusyExport ? 'disabled' : ''
          }>
            ${iconHtml('download', 'hp-icon')}
            <span>حفظ في المعرض (PNG)</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="send-notebook" ${
            isBusyExport ? 'disabled' : ''
          }>
            ${iconHtml('send', 'hp-icon')}
            <span>إرسال للدفتر الأبيض</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="share" ${
            isBusyExport ? 'disabled' : ''
          }>
            ${iconHtml('share-2', 'hp-icon')}
            <span>مشاركة فورية</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="save-project">
            ${iconHtml('folder-plus', 'hp-icon')}
            <span>حفظ كمشروع (PLP)</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="open-projects">
            ${iconHtml('folder-open', 'hp-icon')}
            <span>مشاريعي المحفوظة</span>
          </button>
          <button type="button" class="px-sheet-tile" data-px-sheet-op="open-json">
            ${iconHtml('code-2', 'hp-icon')}
            <span>قوالب JSON / Gemini</span>
          </button>
        </div>
      `;
    } else if (activeSheet === 'edit-text') {
      const isBadge = selectedLayer === 'badge';
      const extra = selectedLayer.startsWith('extra:')
        ? findExtraTitle(selectedLayer.slice(6))
        : null;
      title = isBadge ? 'تعديل نص الشارة' : extra ? 'تعديل النص الإضافي' : 'تعديل العنوان الرئيسي';
      icon = 'pen-line';
      const mainVal = isBadge
        ? editorState.badgeText
        : extra
        ? extra.text
        : editorState.headlineText;

      body = `
        <textarea id="px-edit-main" class="px-textarea" rows="3" placeholder="اكتب النص هنا...">${escapeHtml(
          mainVal
        )}</textarea>
        ${
          !isBadge && !extra
            ? `
              <input id="px-edit-sub" type="text" class="px-input" value="${escapeAttr(
                editorState.subtitleText
              )}" placeholder="السطر الثانوي أو المصدر (اختياري)">
            `
            : ''
        }
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-px-sheet-close>إلغاء</button>
          <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-px-sheet-op="commit-text">
            ${iconHtml('check', 'hp-icon hp-icon-sm')}
            <span>اعتماد النص</span>
          </button>
        </div>
      `;
    } else if (activeSheet === 'news') {
      title = 'سحب عنوان وصورة من خبر جاهز';
      icon = 'newspaper';
      if (isLoadingPosts) {
        body = '<div style="padding:20px;text-align:center;color:var(--hp-ink-muted);">جارٍ جلب أحدث المنشورات...</div>';
      } else if (!Array.isArray(recentPostsCache) || recentPostsCache.length === 0) {
        body = '<div style="padding:18px;text-align:center;color:var(--hp-ink-muted);">لا توجد منشورات متاحة حالياً.</div>';
      } else {
        body = recentPostsCache
          .slice(0, 14)
          .map(
            (p) => `
              <div class="px-list-row">
                <div class="px-list-info">
                  <span class="px-list-title">${escapeHtml(p.title || 'منشور بدون عنوان')}</span>
                  <span class="px-list-sub">${escapeHtml(p.sectionName)} • ${escapeHtml(
              formatRelativeTimeAr(p.updatedAt || p.createdAt)
            )}</span>
                </div>
                <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-px-pull-post="${escapeAttr(
                  p.id
                )}">سحب</button>
              </div>
            `
          )
          .join('');
      }
    } else if (activeSheet === 'projects') {
      title = 'مشاريعي المحفوظة (PLP محلي)';
      icon = 'folder-open';
      const list = readSavedProjects();
      body = `
        <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-px-sheet-op="save-project">
          ${iconHtml('folder-plus', 'hp-icon hp-icon-sm')}
          <span>حفظ التصميم الحالي كمشروع جديد</span>
        </button>
        ${
          list.length === 0
            ? '<div style="padding:16px;text-align:center;color:var(--hp-ink-muted);">لم تحفظ أي مشاريع بعد.</div>'
            : list
                .map(
                  (pr) => `
                    <div class="px-list-row">
                      <div class="px-list-info">
                        <span class="px-list-title">${escapeHtml(pr.name)}</span>
                        <span class="px-list-sub">${escapeHtml(formatRelativeTimeAr(pr.savedAt))}</span>
                      </div>
                      <div style="display:flex;gap:5px;">
                        <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-px-load-proj="${escapeAttr(
                          pr.id
                        )}">فتح</button>
                        <button type="button" class="px-layer-btn is-danger" data-px-del-proj="${escapeAttr(
                          pr.id
                        )}" title="حذف">${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>
                      </div>
                    </div>
                  `
                )
                .join('')
        }
      `;
    } else if (activeSheet === 'json') {
      title = 'قوالب خارجية (JSON / Gemini)';
      icon = 'code-2';
      body = `
        <div class="px-h-rail">
          <button type="button" class="px-chip is-active" data-px-json-op="copy-prompt">نسخ أمر Gemini</button>
          <button type="button" class="px-chip" data-px-json-op="export-cur">تصدير تصميمي كـ JSON</button>
          ${
            jsonPreviewTemplate
              ? '<button type="button" class="px-chip" data-px-json-op="clear-preview">إنهاء المعاينة</button>'
              : ''
          }
        </div>
        <textarea id="px-json-box" class="px-textarea" rows="6" style="font-family:var(--hp-font-mono);font-size:0.78rem;direction:ltr;text-align:left;" placeholder='{ "name": "اسم القالب", ... }'>${escapeHtml(
          jsonDraft
        )}</textarea>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
          <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-px-json-op="preview">معاينة على اللوحة</button>
          ${
            canManageCloudTemplates
              ? '<button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-px-json-op="save-cloud">حفظ القالب للفريق</button>'
              : ''
          }
        </div>
      `;
    }

    backdrop.innerHTML = `
      <div class="px-sheet" role="dialog" aria-modal="true">
        <div class="px-drawer-head">
          <span class="px-drawer-title">
            ${iconHtml(icon, 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(title)}</span>
          </span>
          <button type="button" class="px-top-btn" data-px-sheet-close aria-label="إغلاق">
            ${iconHtml('x', 'hp-icon hp-icon-sm')}
          </button>
        </div>
        <div class="px-sheet-body">${body}</div>
      </div>
    `;
    renderIcons(backdrop);

    if (activeSheet === 'edit-text') {
      const inp = backdrop.querySelector('#px-edit-main');
      if (inp instanceof HTMLTextAreaElement) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    }
  };

  // ===========================================================================
  // 10. إجراءات التصدير (بإخفاء إطار التحديد التفاعلي تلقائياً قبل الحفظ)
  // ===========================================================================

  const renderCleanCanvasForExport = async () => {
    const canvas = container.querySelector('#px-canvas');
    if (!(canvas instanceof HTMLCanvasElement)) return null;
    await renderTemplateToCanvas(canvas, getSelectedTemplate(), editorState, photoSrc, {
      selectedLayerKey: '',
    });
    return canvas;
  };

  const handleDownload = async (btn = null) => {
    if (isBusyExport) return;
    isBusyExport = true;
    if (btn instanceof HTMLButtonElement) setButtonBusy(btn, true, 'تجهيز...');
    try {
      const canvas = await renderCleanCanvasForExport();
      if (!canvas) return;
      await downloadCanvasImage(canvas, editorState.headlineText || getSelectedTemplate().name);
      showToast('تم حفظ الصورة بجودة عالية على جهازك.', { type: 'success' });
      openSheet('');
    } catch (err) {
      showToast(err?.message || 'تعذّر حفظ التصميم.', { type: 'error' });
    } finally {
      isBusyExport = false;
      if (!disposed) {
        if (btn instanceof HTMLButtonElement) setButtonBusy(btn, false);
        scheduleCanvasRedraw();
      }
    }
  };

  const handleShare = async (btn = null) => {
    if (isBusyExport) return;
    isBusyExport = true;
    if (btn instanceof HTMLButtonElement) setButtonBusy(btn, true, 'تجهيز...');
    try {
      const canvas = await renderCleanCanvasForExport();
      if (!canvas) return;
      const res = await shareCanvasImage(canvas, {
        title: editorState.headlineText || ORG_INFO.defaultAuthorName,
        text: editorState.headlineText || '',
        baseName: getSelectedTemplate().name,
      });
      if (res.downloaded) {
        showToast('تم تحميل التصميم لمشاركته من جهازك.', { type: 'info' });
      }
      openSheet('');
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast(err?.message || 'تعذّرت المشاركة.', { type: 'error' });
      }
    } finally {
      isBusyExport = false;
      if (!disposed) {
        if (btn instanceof HTMLButtonElement) setButtonBusy(btn, false);
        scheduleCanvasRedraw();
      }
    }
  };

  const handleSendToNotebook = async (btn = null) => {
    if (isBusyExport) return;
    isBusyExport = true;
    if (btn instanceof HTMLButtonElement) setButtonBusy(btn, true, 'جارٍ الرفع...');
    try {
      const canvas = await renderCleanCanvasForExport();
      if (!canvas) return;
      const uploaded = await uploadCanvasImage(canvas, {
        folder: 'posts/covers',
        fileName: `${getSelectedTemplate().id || 'design'}.webp`,
        quality: 0.93,
      });
      if (disposed) return;

      const payload = {
        title: editorState.headlineText || '',
        coverImageUrl: uploaded.url,
        coverImageKey: uploaded.key,
        coverImageSha256: uploaded.sha256,
        contextLabel: `تصميم جاهز من الاستوديو (${formatBytesAr(uploaded.size)})`,
      };
      if (typeof appState.setModuleHandoff === 'function') {
        appState.setModuleHandoff('notebook', payload);
      } else if (typeof appState.pushModuleHandoff === 'function') {
        appState.pushModuleHandoff('notebook', payload);
      }
      showToast('تم رفع التصميم وإرساله إلى الدفتر الأبيض.', { type: 'success' });
      await navigateTo('notebook');
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع التصميم للدفتر.', { type: 'error', duration: 5000 });
      }
    } finally {
      isBusyExport = false;
      if (!disposed) {
        if (btn instanceof HTMLButtonElement) setButtonBusy(btn, false);
        scheduleCanvasRedraw();
      }
    }
  };

  const handleSaveProject = async () => {
    const defName =
      String(editorState.headlineText || '').trim().slice(0, 36) ||
      `${getSelectedTemplate().name}`;
    const name = await promptModal({
      title: 'حفظ كمشروع (PLP محلي)',
      icon: 'folder-plus',
      label: 'اسم المشروع لاستعادته بكل طبقاته لاحقاً',
      defaultValue: defName,
      required: true,
      confirmText: 'حفظ',
      cancelText: 'إلغاء',
    });
    if (!name || disposed) return;

    const list = readSavedProjects();
    list.unshift({
      id: `proj-${Date.now().toString(36)}`,
      name: name.trim().slice(0, 60),
      templateId: selectedTemplateId,
      editorState: cloneState(editorState),
      photoUrl: /^https?:\/\//i.test(photoSrc) ? photoSrc : '',
      savedAt: Date.now(),
    });
    writeSavedProjects(list);
    showToast('تم حفظ المشروع في «مشاريعي المحفوظة».', { type: 'success' });
    if (activeSheet === 'projects') renderSheetUI();
  };

  // ===========================================================================
  // 11. إجراءات الطبقات (إضافة / تكرار / حذف / توسيط)
  // ===========================================================================

  const addNewTextLayer = () => {
    const count = (editorState.extraTitles || []).length;
    const item = createExtraTitleLayer({
      text: `نص جديد ${count + 1}`,
      yPercent: clamp(32 + count * 9, 14, 78),
      color: editorState.textColor || '#ffffff',
    });
    editorState.extraTitles = [...(editorState.extraTitles || []), item];
    activeCat = 'text';
    activeTool = '';
    pushHistoryNow();
    selectLayerAndSync(`extra:${item.id}`, { switchCategory: true });
    openSheet('edit-text');
  };

  const addNewShapeLayer = (kind = 'rect') => {
    const labels = { rect: 'مستطيل', pill: 'كبسولة', circle: 'دائرة', line: 'خط فاصل' };
    const item = createExtraShapeLayer({
      kind,
      label: labels[kind] || 'شكل هندسي',
      fillColor: editorState.accentColor || '#d91b3e',
      widthPercent: kind === 'circle' ? 28 : kind === 'line' ? 74 : 48,
      heightPercent: kind === 'circle' ? 28 : kind === 'line' ? 2 : 14,
      radius: kind === 'rect' ? 22 : 99,
    });
    editorState.extraShapes = [...(editorState.extraShapes || []), item];
    activeCat = 'elements';
    pushHistoryNow();
    selectLayerAndSync(`shape:${item.id}`, { switchCategory: true });
    showToast('تمت إضافة الشكل — اسحبه أو كبّره بإصبعين.', { type: 'info', duration: 2400 });
  };

  const duplicateSelectedLayer = () => {
    if (selectedLayer.startsWith('extra:')) {
      const orig = findExtraTitle(selectedLayer.slice(6));
      if (!orig) return;
      const copy = createExtraTitleLayer({
        ...orig,
        id: undefined,
        yPercent: clamp((orig.yPercent || 44) + 8, 6, 90),
      });
      editorState.extraTitles = [...editorState.extraTitles, copy];
      pushHistoryNow();
      selectLayerAndSync(`extra:${copy.id}`);
    } else if (selectedLayer.startsWith('img:')) {
      const orig = findExtraImage(selectedLayer.slice(4));
      if (!orig) return;
      const copy = createExtraImageLayer({
        ...orig,
        id: undefined,
        xPercent: clamp((orig.xPercent || 50) + 6, 6, 94),
        yPercent: clamp((orig.yPercent || 35) + 6, 6, 94),
      });
      editorState.extraImages = [...editorState.extraImages, copy];
      pushHistoryNow();
      selectLayerAndSync(`img:${copy.id}`);
    } else if (selectedLayer.startsWith('shape:')) {
      const orig = findExtraShape(selectedLayer.slice(6));
      if (!orig) return;
      const copy = createExtraShapeLayer({
        ...orig,
        id: undefined,
        yPercent: clamp((orig.yPercent || 50) + 8, 6, 94),
      });
      editorState.extraShapes = [...editorState.extraShapes, copy];
      pushHistoryNow();
      selectLayerAndSync(`shape:${copy.id}`);
    } else if (selectedLayer === 'headline') {
      const copy = createExtraTitleLayer({
        text: editorState.headlineText || 'نسخة عنوان',
        fontSize: editorState.fontSize,
        fontFamily: editorState.fontFamily,
        color: editorState.textColor,
        align: editorState.textAlign,
        yPercent: clamp((editorState.textYPercent || 62) - 12, 8, 86),
      });
      editorState.extraTitles = [...(editorState.extraTitles || []), copy];
      pushHistoryNow();
      selectLayerAndSync(`extra:${copy.id}`);
    }
  };

  const deleteOrHideLayer = (key = selectedLayer) => {
    if (!key) return;
    if (key.startsWith('extra:')) {
      editorState.extraTitles = (editorState.extraTitles || []).filter((t) => t.id !== key.slice(6));
      if (selectedLayer === key) selectedLayer = 'headline';
    } else if (key.startsWith('img:')) {
      editorState.extraImages = (editorState.extraImages || []).filter((t) => t.id !== key.slice(4));
      if (selectedLayer === key) selectedLayer = '';
    } else if (key.startsWith('shape:')) {
      editorState.extraShapes = (editorState.extraShapes || []).filter((t) => t.id !== key.slice(6));
      if (selectedLayer === key) selectedLayer = '';
    } else if (key === 'logo') {
      editorState.showLogo = false;
      if (selectedLayer === 'logo') selectedLayer = '';
    } else if (key === 'badge') {
      editorState.showBadge = false;
      if (selectedLayer === 'badge') selectedLayer = '';
    } else if (key === 'headline') {
      editorState.showHeadline = false;
      if (selectedLayer === 'headline') selectedLayer = '';
    } else if (key === 'photo') {
      photoSrc = '';
      if (selectedLayer === 'photo') selectedLayer = '';
    }

    pushHistoryNow();
    renderHudUI();
    renderPropTrayUI();
    if (layersDrawerOpen) renderLayersDrawerUI();
    scheduleCanvasRedraw();
  };

  const applyTemplateById = (tplId) => {
    const found = allTemplates.find((t) => t.id === tplId);
    if (!found) return;
    jsonPreviewTemplate = null;
    selectedTemplateId = found.id;

    const prevTitle = editorState.headlineText;
    const prevSub = editorState.subtitleText;
    const prevLogoShow = editorState.showLogo;
    const prevLogoSrc = editorState.logoSrc;
    const prevLogoShape = editorState.logoShape;
    const prevExtras = editorState.extraTitles || [];
    const prevImgs = editorState.extraImages || [];
    const prevShapes = editorState.extraShapes || [];

    editorState = buildDefaultEditorStateForTemplate(found, {
      title: prevTitle,
      source: prevSub,
    });
    editorState.showLogo = prevLogoShow || editorState.showLogo;
    if (prevLogoSrc) editorState.logoSrc = prevLogoSrc;
    editorState.logoShape = prevLogoShape || 'none';
    editorState.extraTitles = prevExtras;
    editorState.extraImages = prevImgs;
    editorState.extraShapes = prevShapes;

    pushHistoryNow();
    renderHudUI();
    renderPropTrayUI();
    fitCanvasToStage();
    scheduleCanvasRedraw();
  };

  // ===========================================================================
  // 12. بناء الهيكل الثابت بالكامل (100dvh بلا أي تمرير عمودي)
  // ===========================================================================

  container.innerHTML = `
    <div class="px-app">
      <header class="px-topbar">
        <div class="px-top-group">
          <button type="button" class="px-top-btn" data-px-top="exit" aria-label="خروج">
            ${iconHtml('chevron-right', 'hp-icon')}
          </button>
          <button type="button" class="px-top-btn is-soft" data-px-top="add" title="إضافة نص أو صورة مفرغة أو شعار أو شكل">
            ${iconHtml('plus', 'hp-icon hp-icon-sm')}
            <span>إضافة</span>
          </button>
          <button type="button" class="px-top-btn is-primary" data-px-top="export" title="حفظ وتصدير ومشاركة">
            ${iconHtml('download', 'hp-icon hp-icon-sm')}
            <span>حفظ</span>
          </button>
        </div>

        <div class="px-top-group">
          <button type="button" class="px-top-btn" data-px-top="undo" title="تراجع" aria-label="تراجع">
            ${iconHtml('undo-2', 'hp-icon hp-icon-sm')}
          </button>
          <button type="button" class="px-top-btn" data-px-top="redo" title="إعادة" aria-label="إعادة">
            ${iconHtml('redo-2', 'hp-icon hp-icon-sm')}
          </button>
          <button type="button" class="px-top-btn" data-px-top="grid" title="الشبكة والتوسيط" aria-label="الشبكة">
            ${iconHtml('grid', 'hp-icon hp-icon-sm')}
          </button>
          <button type="button" class="px-top-btn" data-px-top="layers" title="الطبقات" aria-label="الطبقات">
            ${iconHtml('layers', 'hp-icon hp-icon-sm')}
            <span class="px-top-count" data-px-layers-count>0</span>
          </button>
        </div>
      </header>

      <main id="px-stage" class="px-stage">
        <div class="px-stage-hud" data-px-stage-hud></div>

        <div id="px-canvas-frame" class="px-canvas-frame">
          <canvas id="px-canvas" width="${editorState.canvasWidth}" height="${editorState.canvasHeight}"></canvas>
          <div class="px-guide-layer" data-px-guide-layer>
            <div class="px-guide-line-v" data-px-guide-v></div>
            <div class="px-guide-line-h" data-px-guide-h></div>
            <div class="px-guide-safe"></div>
          </div>
          <div class="px-coords-hud" data-px-coords></div>
        </div>
      </main>

      <footer class="px-bottom-area">
        <div class="px-prop-tray" data-px-prop-tray hidden></div>
        <div class="px-tools-strip" data-px-tools-strip></div>

        <nav class="px-cat-bar" role="tablist" aria-label="أقسام التصميم">
          <button type="button" role="tab" class="px-cat-btn" data-px-cat="templates">
            ${iconHtml('layout-template', 'hp-icon hp-icon-sm')}
            <span>القوالب</span>
          </button>
          <button type="button" role="tab" class="px-cat-btn is-active" data-px-cat="text">
            <span class="px-cat-letter">A</span>
            <span>النص</span>
          </button>
          <button type="button" role="tab" class="px-cat-btn" data-px-cat="elements">
            ${iconHtml('shapes', 'hp-icon hp-icon-sm')}
            <span>العناصر</span>
          </button>
          <button type="button" role="tab" class="px-cat-btn" data-px-cat="bg">
            ${iconHtml('layers-2', 'hp-icon hp-icon-sm')}
            <span>الخلفية</span>
          </button>
          <button type="button" role="tab" class="px-cat-btn" data-px-cat="fx">
            ${iconHtml('wand-2', 'hp-icon hp-icon-sm')}
            <span>الفلاتر</span>
          </button>
        </nav>
      </footer>

      <div class="px-overlay-backdrop" data-px-layers-backdrop hidden>
        <aside class="px-layers-drawer" role="dialog" aria-label="إدارة الطبقات">
          <div class="px-drawer-head">
            <span class="px-drawer-title">
              ${iconHtml('layers', 'hp-icon hp-icon-sm')}
              <span>إدارة الطبقات</span>
            </span>
            <button type="button" class="px-top-btn" data-px-layers-close aria-label="إغلاق">
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>
          <div class="px-drawer-list" data-px-layers-list></div>
        </aside>
      </div>

      <div class="px-sheet-backdrop" data-px-sheet-backdrop hidden></div>

      <input type="file" id="px-bg-photo-file" accept="image/*" hidden>
      <input type="file" id="px-png-layer-file" accept="image/*" hidden>
      <input type="file" id="px-logo-file" accept="image/*" hidden>
    </div>
  `;

  renderIcons(container);
  syncTopBarMeta();
  renderHudUI();
  renderCatBarUI();
  renderToolsStripUI();
  fitCanvasToStage();
  scheduleCanvasRedraw();

  const stageEl = container.querySelector('#px-stage');
  if (stageEl && typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => fitCanvasToStage());
    resizeObserver.observe(stageEl);
  }
  const onWinResize = () => fitCanvasToStage();
  window.addEventListener('resize', onWinResize);
  const unbindGestures = bindCanvasGestures();

  // ===========================================================================
  // 13. معالجة جميع أحداث الإدخال والملفات والأزرار والأدراج
  // ===========================================================================

  const onInput = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    if (target.id === 'px-tpl-search' && target instanceof HTMLInputElement) {
      templateQuery = target.value;
      renderPropTrayUI();
      const reopened = container.querySelector('#px-tpl-search');
      if (reopened instanceof HTMLInputElement) {
        reopened.focus();
        reopened.setSelectionRange(reopened.value.length, reopened.value.length);
      }
      return;
    }

    if (target.id === 'px-json-box' && target instanceof HTMLTextAreaElement) {
      jsonDraft = target.value;
      return;
    }

    const colorKey = target.getAttribute('data-px-color-input');
    if (colorKey && target instanceof HTMLInputElement) {
      const val = target.value;
      if (colorKey === 'active-text') {
        if (selectedLayer === 'badge') editorState.accentColor = val;
        else if (selectedLayer.startsWith('extra:')) {
          const t = findExtraTitle(selectedLayer.slice(6));
          if (t) t.color = val;
        } else {
          editorState.textColor = val;
        }
      } else if (colorKey === 'active-el') {
        if (selectedLayer.startsWith('shape:')) {
          const sh = findExtraShape(selectedLayer.slice(6));
          if (sh) sh.fillColor = val;
        } else if (selectedLayer.startsWith('img:')) {
          const im = findExtraImage(selectedLayer.slice(4));
          if (im) im.borderColor = val;
        } else {
          editorState.accentColor = val;
        }
      } else {
        editorState.bgTransparent = false;
        editorState[colorKey] = val;
      }
      scheduleHistoryPush();
      scheduleCanvasRedraw();
      return;
    }

    const sliderKey = target.getAttribute('data-px-slider');
    if (sliderKey && target instanceof HTMLInputElement) {
      const val = Number(target.value);
      const valBadge = container.querySelector(`[data-px-val="${sliderKey}"]`);

      if (sliderKey === 'active-size') {
        if (selectedLayer === 'badge') {
          editorState.badgeScale = val;
          if (valBadge) valBadge.textContent = `${val}%`;
        } else if (selectedLayer.startsWith('extra:')) {
          const t = findExtraTitle(selectedLayer.slice(6));
          if (t) t.fontSize = val;
          if (valBadge) valBadge.textContent = `${val}px`;
        } else {
          editorState.fontSize = val;
          if (valBadge) valBadge.textContent = `${val}px`;
        }
      } else if (sliderKey === 'txt-stroke') {
        if (selectedLayer.startsWith('extra:')) {
          const t = findExtraTitle(selectedLayer.slice(6));
          if (t) t.strokeWidth = val;
        } else {
          editorState.headlineStroke = val;
        }
        if (valBadge) valBadge.textContent = String(val);
      } else if (sliderKey === 'active-shadow') {
        if (selectedLayer.startsWith('extra:')) {
          const t = findExtraTitle(selectedLayer.slice(6));
          if (t) t.shadowBlur = val;
        } else if (selectedLayer.startsWith('img:')) {
          const im = findExtraImage(selectedLayer.slice(4));
          if (im) im.shadowBlur = val;
        } else if (selectedLayer === 'logo') {
          editorState.logoShadowBlur = val;
        } else {
          editorState.headlineShadowBlur = val;
        }
        if (valBadge) valBadge.textContent = String(val);
      } else if (sliderKey === 'txt-lh') {
        if (selectedLayer.startsWith('extra:')) {
          const t = findExtraTitle(selectedLayer.slice(6));
          if (t) t.lineHeight = val;
        } else {
          editorState.headlineLineHeight = val;
        }
        if (valBadge) valBadge.textContent = String(val);
      } else if (sliderKey === 'active-rot') {
        const cur = getLayerScaleAndRot(selectedLayer || 'headline');
        setLayerScaleAndRot(selectedLayer || 'headline', cur.size, val);
        if (valBadge) valBadge.textContent = `${val}°`;
      } else if (sliderKey === 'active-opacity') {
        if (selectedLayer === 'headline') editorState.headlineOpacity = val;
        else if (selectedLayer === 'badge') editorState.badgeOpacity = val;
        else if (selectedLayer === 'logo') editorState.logoOpacity = val;
        else if (selectedLayer.startsWith('extra:')) {
          const t = findExtraTitle(selectedLayer.slice(6));
          if (t) t.opacity = val;
        } else if (selectedLayer.startsWith('img:')) {
          const im = findExtraImage(selectedLayer.slice(4));
          if (im) im.opacity = val;
        } else if (selectedLayer.startsWith('shape:')) {
          const sh = findExtraShape(selectedLayer.slice(6));
          if (sh) sh.opacity = val;
        }
        if (valBadge) valBadge.textContent = `${val}%`;
      } else if (sliderKey === 'el-size') {
        if (selectedLayer.startsWith('img:')) {
          const im = findExtraImage(selectedLayer.slice(4));
          if (im) im.size = val;
        } else {
          editorState.logoSize = val;
        }
        if (valBadge) valBadge.textContent = `${val}px`;
      } else if (sliderKey === 'shape-w' || sliderKey === 'shape-h' || sliderKey === 'shape-rad') {
        const sh = selectedLayer.startsWith('shape:')
          ? findExtraShape(selectedLayer.slice(6))
          : null;
        if (sh) {
          if (sliderKey === 'shape-w') {
            sh.widthPercent = val;
            if (valBadge) valBadge.textContent = `${val}%`;
          } else if (sliderKey === 'shape-h') {
            sh.heightPercent = val;
            if (valBadge) valBadge.textContent = `${val}%`;
          } else {
            sh.radius = val;
            if (valBadge) valBadge.textContent = String(val);
          }
        }
      } else if (sliderKey === 'el-border') {
        if (selectedLayer.startsWith('shape:')) {
          const sh = findExtraShape(selectedLayer.slice(6));
          if (sh) sh.strokeWidth = val;
        } else if (selectedLayer.startsWith('img:')) {
          const im = findExtraImage(selectedLayer.slice(4));
          if (im) im.borderWidth = val;
        }
        if (valBadge) valBadge.textContent = `${val}px`;
      } else {
        editorState[sliderKey] = val;
        if (sliderKey.startsWith('photo')) editorState.photoFilterPreset = 'custom';
        const suffix = sliderKey === 'photoBlur' ? 'px' : '%';
        if (valBadge) valBadge.textContent = `${val}${suffix}`;
      }

      scheduleHistoryPush();
      scheduleCanvasRedraw();
    }
  };

  const onChange = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== 'file') return;
    const file = target.files?.[0];
    target.value = '';
    if (!file) return;

    const url = URL.createObjectURL(file);
    createdObjectUrls.push(url);

    if (target.id === 'px-bg-photo-file') {
      photoSrc = url;
      if (editorState.photoFrame === 'none') editorState.photoFrame = 'full';
      editorState.bgTransparent = false;
      pushHistoryNow();
      selectLayerAndSync('photo');
      showToast('تم تحميل الصورة الخلفية — اسحبها أو كبّرها بإصبعين.', { type: 'success' });
    } else if (target.id === 'px-png-layer-file') {
      const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 22) || 'صورة مفرغة';
      const item = createExtraImageLayer({
        label: cleanName,
        src: url,
        shape: 'none', // مفرغة PNG بشفافية 100% افتراضياً
        size: 320,
      });
      editorState.extraImages = [...(editorState.extraImages || []), item];
      pushHistoryNow();
      selectLayerAndSync(`img:${item.id}`, { switchCategory: true });
      showToast('تمت إضافة الصورة المفرغة — حرّكها وكبّرها ودوّرها باللمس.', { type: 'success' });
    } else if (target.id === 'px-logo-file') {
      editorState.logoSrc = url;
      editorState.showLogo = true;
      editorState.logoShape = 'none'; // إزالة أي مربع أبيض ليظهر الشعار المفرغ صافياً 100%
      pushHistoryNow();
      selectLayerAndSync('logo', { switchCategory: true });
      showToast('تم رفع الشعار المفرغ بنجاح — حرّكه وكبّره بإصبعيك.', { type: 'success' });
    }
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    // 1) إغلاق النوافذ عند النقر على الخلفية
    if (el.hasAttribute('data-px-layers-backdrop') || el.closest('[data-px-layers-close]')) {
      layersDrawerOpen = false;
      renderLayersDrawerUI();
      return;
    }
    if (el.hasAttribute('data-px-sheet-backdrop') || el.closest('[data-px-sheet-close]')) {
      openSheet('');
      return;
    }

    // 2) الشريط العلوي
    const topBtn = el.closest('[data-px-top]');
    if (topBtn instanceof HTMLButtonElement) {
      const op = topBtn.getAttribute('data-px-top');
      if (op === 'exit') await goBack('dashboard');
      else if (op === 'add') openSheet('add');
      else if (op === 'export') openSheet('export');
      else if (op === 'undo') handleUndo();
      else if (op === 'redo') handleRedo();
      else if (op === 'grid') {
        showGrid = !showGrid;
        topBtn.classList.toggle('is-active', showGrid);
        const guide = container.querySelector('[data-px-guide-layer]');
        if (guide) guide.classList.toggle('show-grid', showGrid);
      } else if (op === 'layers') {
        layersDrawerOpen = !layersDrawerOpen;
        renderLayersDrawerUI();
      }
      return;
    }

    // 3) أزرار شريط HUD فوق اللوحة
    const hudBtn = el.closest('[data-px-hud]');
    if (hudBtn instanceof HTMLButtonElement) {
      const op = hudBtn.getAttribute('data-px-hud');
      if (op === 'edit') openSheet('edit-text');
      else if (op === 'dup') duplicateSelectedLayer();
      else if (op === 'center' && selectedLayer) {
        setLayerCoords(selectedLayer, 50, 50);
        pushHistoryNow();
        scheduleCanvasRedraw();
      } else if (op === 'remove') deleteOrHideLayer(selectedLayer);
      return;
    }

    // 4) التبويبات الخمسة السفلية
    const catBtn = el.closest('[data-px-cat]');
    if (catBtn instanceof HTMLButtonElement) {
      const nextCat = catBtn.getAttribute('data-px-cat') || 'text';
      activeCat = nextCat;
      activeTool = nextCat === 'templates' ? 'tpl-list' : '';
      renderCatBarUI();
      renderToolsStripUI();
      renderPropTrayUI();
      return;
    }

    // 5) أزرار شريط الأدوات الأفقي
    const toolBtn = el.closest('[data-px-tool]');
    if (toolBtn instanceof HTMLButtonElement) {
      const tid = toolBtn.getAttribute('data-px-tool') || '';
      const ttype = toolBtn.getAttribute('data-px-tool-type');

      if (ttype === 'action') {
        if (tid === 'act-add-text') addNewTextLayer();
        else if (tid === 'act-edit-text') {
          if (!isTextLikeLayer(selectedLayer)) selectedLayer = 'headline';
          openSheet('edit-text');
        } else if (tid === 'act-add-img') {
          container.querySelector('#px-png-layer-file')?.click();
        } else if (tid === 'act-pick-logo') {
          container.querySelector('#px-logo-file')?.click();
        } else if (tid === 'act-pick-photo') {
          container.querySelector('#px-bg-photo-file')?.click();
        } else if (tid === 'act-transparent') {
          editorState.bgTransparent = !editorState.bgTransparent;
          if (editorState.bgTransparent) editorState.photoFrame = 'none';
          pushHistoryNow();
          renderToolsStripUI();
          scheduleCanvasRedraw();
          showToast(
            editorState.bgTransparent
              ? 'تم تفعيل الخلفية الشفافة (تُحفظ بصيغة PNG مفرغة).'
              : 'تمت إعادة الخلفية الملونة.',
            { type: 'info', duration: 2500 }
          );
        } else if (tid === 'act-dup-layer') duplicateSelectedLayer();
        else if (tid === 'act-del-layer') deleteOrHideLayer(selectedLayer);
        else if (tid === 'act-pull-news') openSheet('news');
        else if (tid === 'act-projects') openSheet('projects');
        else if (tid === 'act-json') openSheet('json');
        else if (tid === 'act-pin-tpl') {
          const tplId = getSelectedTemplate().id;
          const pinned = toggleUserPinnedTemplate(tplId);
          allTemplates = allTemplates.map((t) =>
            t.id === tplId ? { ...t, userPinned: pinned, isPinned: Boolean(t.adminPinned || pinned) } : t
          );
          templateSearchIndex.updateItems(allTemplates);
          showToast(pinned ? 'تم تثبيت القالب.' : 'تم إلغاء تثبيت القالب.', { type: 'info' });
        } else if (tid === 'act-reset-tpl') {
          const prevTitle = editorState.headlineText;
          editorState = buildDefaultEditorStateForTemplate(getSelectedTemplate(), { title: prevTitle });
          pushHistoryNow();
          renderHudUI();
          fitCanvasToStage();
          scheduleCanvasRedraw();
          showToast('تمت إعادة ضبط القالب.', { type: 'info' });
        } else if (tid === 'act-reset-fx') {
          Object.assign(editorState, {
            photoScale: 100,
            photoOffsetX: 0,
            photoOffsetY: 0,
            photoRotation: 0,
            photoFlipX: false,
            photoFlipY: false,
            photoFilterPreset: 'original',
            ...PHOTO_FILTER_PRESETS[0].values,
          });
          pushHistoryNow();
          renderPropTrayUI();
          scheduleCanvasRedraw();
          showToast('تم تصفير جميع الفلاتر وتعديلات الصورة.', { type: 'info' });
        }
        return;
      }

      // فتح أو إغلاق درج الخصائص المدمج للأداة
      activeTool = activeTool === tid ? '' : tid;
      renderToolsStripUI();
      renderPropTrayUI();
      return;
    }

    // 6) إغلاق درج الخصائص (زر تم)
    if (el.closest('[data-px-tray-close]')) {
      activeTool = '';
      renderToolsStripUI();
      renderPropTrayUI();
      return;
    }

    // 7) إجراءات داخل درج الخصائص المدمج
    const selectTplId = el.closest('[data-px-select-tpl]')?.getAttribute('data-px-select-tpl');
    if (selectTplId) {
      applyTemplateById(selectTplId);
      return;
    }

    const sizeAttr = el.closest('[data-px-size]')?.getAttribute('data-px-size');
    if (sizeAttr) {
      const [w, h] = sizeAttr.split('x').map((n) => Number(n));
      if (w >= 480 && h >= 480) {
        editorState.canvasWidth = w;
        editorState.canvasHeight = h;
        pushHistoryNow();
        renderPropTrayUI();
        fitCanvasToStage();
        scheduleCanvasRedraw();
      }
      return;
    }

    const stepAttr = el.closest('[data-px-step]')?.getAttribute('data-px-step');
    if (stepAttr) {
      const [kind, deltaStr] = stepAttr.split(':');
      const delta = Number(deltaStr);
      const key = selectedLayer || 'headline';
      const cur = getLayerScaleAndRot(key);
      if (kind === 'size') {
        setLayerScaleAndRot(key, cur.size + delta, cur.rot);
      } else if (kind === 'rot') {
        setLayerScaleAndRot(key, cur.size, cur.rot + delta);
      }
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const fontId = el.closest('[data-px-set-font]')?.getAttribute('data-px-set-font');
    if (fontId) {
      if (selectedLayer.startsWith('extra:')) {
        const t = findExtraTitle(selectedLayer.slice(6));
        if (t) t.fontFamily = fontId;
      } else {
        editorState.fontFamily = fontId;
      }
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const colHex = el.closest('[data-px-set-color]')?.getAttribute('data-px-set-color');
    if (colHex) {
      if (selectedLayer === 'badge') editorState.accentColor = colHex;
      else if (selectedLayer.startsWith('extra:')) {
        const t = findExtraTitle(selectedLayer.slice(6));
        if (t) t.color = colHex;
      } else {
        editorState.textColor = colHex;
      }
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const txtBg = el.closest('[data-px-set-txtbg]')?.getAttribute('data-px-set-txtbg');
    if (txtBg) {
      if (selectedLayer.startsWith('extra:')) {
        const t = findExtraTitle(selectedLayer.slice(6));
        if (t) t.bgColor = txtBg;
      } else {
        editorState.headlineBgColor = txtBg;
      }
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const strokeCol = el.closest('[data-px-set-stroke-color]')?.getAttribute('data-px-set-stroke-color');
    if (strokeCol) {
      if (selectedLayer.startsWith('extra:')) {
        const t = findExtraTitle(selectedLayer.slice(6));
        if (t) t.strokeColor = strokeCol;
      } else {
        editorState.headlineStrokeColor = strokeCol;
      }
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const alignVal = el.closest('[data-px-align]')?.getAttribute('data-px-align');
    if (alignVal) {
      if (selectedLayer.startsWith('extra:')) {
        const t = findExtraTitle(selectedLayer.slice(6));
        if (t) t.align = alignVal;
      } else {
        editorState.textAlign = alignVal;
        editorState.textXPercent = alignVal === 'center' ? 50 : alignVal === 'left' ? 8 : 92;
      }
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    if (el.closest('[data-px-reset-rot]')) {
      const cur = getLayerScaleAndRot(selectedLayer || 'headline');
      setLayerScaleAndRot(selectedLayer || 'headline', cur.size, 0);
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const flipAxis = el.closest('[data-px-flip-img]')?.getAttribute('data-px-flip-img');
    if (flipAxis && selectedLayer.startsWith('img:')) {
      const im = findExtraImage(selectedLayer.slice(4));
      if (im) {
        if (flipAxis === 'x') im.flipX = !im.flipX;
        else im.flipY = !im.flipY;
        pushHistoryNow();
        renderPropTrayUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    const nudgeAttr = el.closest('[data-px-nudge]')?.getAttribute('data-px-nudge');
    if (nudgeAttr && selectedLayer) {
      const [dx, dy] = nudgeAttr.split(':').map((n) => Number(n));
      const cur = getLayerCoords(selectedLayer);
      setLayerCoords(selectedLayer, cur.x + dx, cur.y + dy);
      pushHistoryNow();
      scheduleCanvasRedraw();
      return;
    }

    const centerAxis = el.closest('[data-px-center-axis]')?.getAttribute('data-px-center-axis');
    if (centerAxis && selectedLayer) {
      const cur = getLayerCoords(selectedLayer);
      const nx = centerAxis === 'x' || centerAxis === 'both' ? 50 : cur.x;
      const ny = centerAxis === 'y' || centerAxis === 'both' ? 50 : cur.y;
      setLayerCoords(selectedLayer, nx, ny);
      pushHistoryNow();
      scheduleCanvasRedraw();
      return;
    }

    if (el.closest('[data-px-edit-badge]')) {
      selectedLayer = 'badge';
      openSheet('edit-text');
      return;
    }

    const badgeStyle = el.closest('[data-px-badge-style]')?.getAttribute('data-px-badge-style');
    if (badgeStyle) {
      editorState.badgeStyle = badgeStyle;
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const addShapeKind = el.closest('[data-px-add-shape]')?.getAttribute('data-px-add-shape');
    if (addShapeKind) {
      addNewShapeLayer(addShapeKind);
      return;
    }

    const elShape = el.closest('[data-px-el-shape]')?.getAttribute('data-px-el-shape');
    if (elShape) {
      if (selectedLayer.startsWith('img:')) {
        const im = findExtraImage(selectedLayer.slice(4));
        if (im) im.shape = elShape;
      } else {
        editorState.logoShape = elShape;
      }
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const elColor = el.closest('[data-px-set-elcolor]')?.getAttribute('data-px-set-elcolor');
    if (elColor) {
      if (selectedLayer.startsWith('shape:')) {
        const sh = findExtraShape(selectedLayer.slice(6));
        if (sh) sh.fillColor = elColor;
      } else if (selectedLayer.startsWith('img:')) {
        const im = findExtraImage(selectedLayer.slice(4));
        if (im) im.borderColor = elColor;
      } else {
        editorState.accentColor = elColor;
      }
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const bgPresetIdx = el.closest('[data-px-bg-preset]')?.getAttribute('data-px-bg-preset');
    if (bgPresetIdx !== null && bgPresetIdx !== undefined) {
      const g = BG_GRADIENT_PRESETS[Number(bgPresetIdx)];
      if (g) {
        editorState.bgTransparent = false;
        editorState.bgColorStart = g.start;
        editorState.bgColorEnd = g.end;
        pushHistoryNow();
        renderToolsStripUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    const photoFrame = el.closest('[data-px-photo-frame]')?.getAttribute('data-px-photo-frame');
    if (photoFrame) {
      editorState.photoFrame = photoFrame;
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const ovStyle = el.closest('[data-px-ov-style]')?.getAttribute('data-px-ov-style');
    if (ovStyle) {
      editorState.overlayStyle = ovStyle;
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const brandStyle = el.closest('[data-px-brand-style]')?.getAttribute('data-px-brand-style');
    if (brandStyle) {
      editorState.brandBarStyle = brandStyle;
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const filterId = el.closest('[data-px-filter]')?.getAttribute('data-px-filter');
    if (filterId) {
      const preset = PHOTO_FILTER_PRESETS.find((p) => p.id === filterId);
      if (preset) {
        editorState.photoFilterPreset = preset.id;
        Object.assign(editorState, preset.values);
        pushHistoryNow();
        renderPropTrayUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    if (el.closest('[data-px-reset-photo-pos]')) {
      editorState.photoScale = 100;
      editorState.photoOffsetX = 0;
      editorState.photoOffsetY = 0;
      editorState.photoRotation = 0;
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    const toggleKey = el.closest('[data-px-toggle]')?.getAttribute('data-px-toggle');
    if (toggleKey && toggleKey in editorState) {
      editorState[toggleKey] = !editorState[toggleKey];
      pushHistoryNow();
      renderPropTrayUI();
      scheduleCanvasRedraw();
      return;
    }

    // 8) إجراءات درج الطبقات الجانبي
    const visKey = el.closest('[data-px-layer-vis]')?.getAttribute('data-px-layer-vis');
    if (visKey) {
      event.stopPropagation();
      if (visKey === 'logo') editorState.showLogo = !editorState.showLogo;
      else if (visKey === 'headline') editorState.showHeadline = !(editorState.showHeadline !== false);
      else if (visKey === 'badge') editorState.showBadge = !(editorState.showBadge !== false);
      else if (visKey === 'photo') {
        editorState.photoFrame = editorState.photoFrame === 'none' ? 'full' : 'none';
      } else if (visKey.startsWith('extra:')) {
        const t = findExtraTitle(visKey.slice(6));
        if (t) t.visible = !(t.visible !== false);
      } else if (visKey.startsWith('img:')) {
        const im = findExtraImage(visKey.slice(4));
        if (im) im.visible = !(im.visible !== false);
      } else if (visKey.startsWith('shape:')) {
        const sh = findExtraShape(visKey.slice(6));
        if (sh) sh.visible = !(sh.visible !== false);
      }
      pushHistoryNow();
      renderLayersDrawerUI();
      scheduleCanvasRedraw();
      return;
    }

    const lockKey = el.closest('[data-px-layer-lock]')?.getAttribute('data-px-layer-lock');
    if (lockKey) {
      event.stopPropagation();
      if (lockKey === 'logo') editorState.logoLocked = !editorState.logoLocked;
      else if (lockKey === 'headline') editorState.headlineLocked = !editorState.headlineLocked;
      else if (lockKey === 'badge') editorState.badgeLocked = !editorState.badgeLocked;
      else if (lockKey === 'photo') editorState.photoLocked = !editorState.photoLocked;
      else if (lockKey.startsWith('extra:')) {
        const t = findExtraTitle(lockKey.slice(6));
        if (t) t.locked = !t.locked;
      } else if (lockKey.startsWith('img:')) {
        const im = findExtraImage(lockKey.slice(4));
        if (im) im.locked = !im.locked;
      } else if (lockKey.startsWith('shape:')) {
        const sh = findExtraShape(lockKey.slice(6));
        if (sh) sh.locked = !sh.locked;
      }
      renderLayersDrawerUI();
      return;
    }

    const delLayerKey = el.closest('[data-px-layer-del]')?.getAttribute('data-px-layer-del');
    if (delLayerKey) {
      event.stopPropagation();
      deleteOrHideLayer(delLayerKey);
      return;
    }

    const pickLayerKey = el.closest('[data-px-layer-pick]')?.getAttribute('data-px-layer-pick');
    if (pickLayerKey) {
      layersDrawerOpen = false;
      renderLayersDrawerUI();
      selectLayerAndSync(pickLayerKey, { switchCategory: pickLayerKey !== 'photo' });
      return;
    }

    // 9) إجراءات النوافذ السفلية (إضافة + / تصدير / تحرير النص / خبر / مشاريع / JSON)
    const sheetOpBtn = el.closest('[data-px-sheet-op]');
    if (sheetOpBtn instanceof HTMLButtonElement) {
      const op = sheetOpBtn.getAttribute('data-px-sheet-op');

      if (op === 'add-text') {
        openSheet('');
        addNewTextLayer();
      } else if (op === 'add-png') {
        openSheet('');
        container.querySelector('#px-png-layer-file')?.click();
      } else if (op === 'pick-logo') {
        openSheet('');
        container.querySelector('#px-logo-file')?.click();
      } else if (op === 'add-shape') {
        openSheet('');
        activeCat = 'elements';
        activeTool = 'el-shapes';
        renderCatBarUI();
        renderToolsStripUI();
        renderPropTrayUI();
      } else if (op === 'pick-bg-photo') {
        openSheet('');
        container.querySelector('#px-bg-photo-file')?.click();
      } else if (op === 'pull-news') {
        await openSheet('news');
      } else if (op === 'download') {
        await handleDownload(sheetOpBtn);
      } else if (op === 'share') {
        await handleShare(sheetOpBtn);
      } else if (op === 'send-notebook') {
        await handleSendToNotebook(sheetOpBtn);
      } else if (op === 'save-project') {
        openSheet('');
        await handleSaveProject();
      } else if (op === 'open-projects') {
        openSheet('projects');
      } else if (op === 'open-json') {
        openSheet('json');
      } else if (op === 'commit-text') {
        const mainEl = container.querySelector('#px-edit-main');
        const subEl = container.querySelector('#px-edit-sub');
        const mainText = mainEl instanceof HTMLTextAreaElement ? mainEl.value : '';

        if (selectedLayer === 'badge') {
          editorState.badgeText = mainText.trim();
          editorState.showBadge = Boolean(editorState.badgeText);
        } else if (selectedLayer.startsWith('extra:')) {
          const t = findExtraTitle(selectedLayer.slice(6));
          if (t) t.text = mainText;
        } else {
          editorState.headlineText = mainText;
          if (subEl instanceof HTMLInputElement) {
            editorState.subtitleText = subEl.value;
          }
        }
        openSheet('');
        pushHistoryNow();
        renderHudUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    // سحب منشور جاهز
    const pullId = el.closest('[data-px-pull-post]')?.getAttribute('data-px-pull-post');
    if (pullId && Array.isArray(recentPostsCache)) {
      const p = recentPostsCache.find((x) => x.id === pullId);
      if (p) {
        editorState.headlineText = p.title || editorState.headlineText;
        editorState.subtitleText = p.sourceLabel || p.sectionName || editorState.subtitleText;
        if (p.isBreaking) {
          editorState.badgeText = 'عاجل';
          editorState.showBadge = true;
        }
        if (p.coverImageUrl) {
          photoSrc = p.coverImageUrl;
          if (editorState.photoFrame === 'none') editorState.photoFrame = 'full';
          editorState.bgTransparent = false;
        }
        openSheet('');
        pushHistoryNow();
        renderHudUI();
        scheduleCanvasRedraw();
        showToast('تم سحب عنوان وصورة الخبر إلى لوحة التصميم.', { type: 'success' });
      }
      return;
    }

    // فتح وحذف مشروع محلي
    const loadProjId = el.closest('[data-px-load-proj]')?.getAttribute('data-px-load-proj');
    if (loadProjId) {
      const pr = readSavedProjects().find((x) => x.id === loadProjId);
      if (pr?.editorState) {
        if (pr.templateId && allTemplates.some((t) => t.id === pr.templateId)) {
          selectedTemplateId = pr.templateId;
        }
        editorState = cloneState(pr.editorState);
        if (pr.photoUrl) photoSrc = pr.photoUrl;
        openSheet('');
        pushHistoryNow();
        renderHudUI();
        fitCanvasToStage();
        scheduleCanvasRedraw();
        showToast(`تم فتح المشروع «${pr.name}».`, { type: 'success' });
      }
      return;
    }

    const delProjId = el.closest('[data-px-del-proj]')?.getAttribute('data-px-del-proj');
    if (delProjId) {
      const next = readSavedProjects().filter((x) => x.id !== delProjId);
      writeSavedProjects(next);
      renderSheetUI();
      return;
    }

    // عمليات قوالب JSON و Gemini
    const jsonOpBtn = el.closest('[data-px-json-op]');
    if (jsonOpBtn instanceof HTMLButtonElement) {
      const op = jsonOpBtn.getAttribute('data-px-json-op');
      if (op === 'copy-prompt') {
        await copyToClipboard(GEMINI_TEMPLATE_SPEC_PROMPT, 'تم نسخ أمر توليد قالب Gemini.');
      } else if (op === 'export-cur') {
        const exported = exportTemplateJsonFromState(getSelectedTemplate(), editorState);
        jsonDraft = JSON.stringify(exported, null, 2);
        renderSheetUI();
        await copyToClipboard(jsonDraft, 'تم توليد ونسخ كود JSON لتصميمك.');
      } else if (op === 'preview') {
        try {
          const norm = validateAndNormalizeTemplateJson(jsonDraft);
          jsonPreviewTemplate = norm;
          const prevTitle = editorState.headlineText;
          editorState = buildDefaultEditorStateForTemplate(norm, { title: prevTitle });
          openSheet('');
          pushHistoryNow();
          fitCanvasToStage();
          scheduleCanvasRedraw();
          showToast(`تمت معاينة القالب «${norm.name}».`, { type: 'success' });
        } catch (err) {
          showToast(err?.message || 'كود JSON غير صالح.', { type: 'error', duration: 4800 });
        }
      } else if (op === 'clear-preview') {
        jsonPreviewTemplate = null;
        openSheet('');
        scheduleCanvasRedraw();
      } else if (op === 'save-cloud') {
        setButtonBusy(jsonOpBtn, true, 'حفظ...');
        try {
          const saved = await saveCustomTemplate(jsonDraft);
          if (disposed) return;
          jsonPreviewTemplate = null;
          allTemplates = [saved, ...allTemplates.filter((t) => t.id !== saved.id)];
          templateSearchIndex.updateItems(allTemplates);
          selectedTemplateId = saved.id;
          openSheet('');
          scheduleCanvasRedraw();
          showToast(`تم حفظ القالب «${saved.name}» في السحابة للفريق.`, { type: 'success' });
        } catch (err) {
          if (!disposed) showToast(err?.message || 'تعذّر حفظ القالب.', { type: 'error' });
        } finally {
          if (!disposed) setButtonBusy(jsonOpBtn, false);
        }
      } else if (op === 'delete-cloud') {
        const cur = getSelectedTemplate();
        if (cur.source !== 'custom') return;
        const ok = await confirmModal({
          title: 'حذف القالب السحابي',
          icon: 'trash-2',
          tone: 'danger',
          message: `هل تريد حذف القالب «${cur.name}»؟`,
          confirmText: 'حذف',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        await deleteCustomTemplate(cur.id);
        allTemplates = allTemplates.filter((t) => t.id !== cur.id);
        templateSearchIndex.updateItems(allTemplates);
        selectedTemplateId = allTemplates[0]?.id || '';
        scheduleCanvasRedraw();
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    if (canvasRenderRaf) window.cancelAnimationFrame(canvasRenderRaf);
    if (historyDebounceTimer) window.clearTimeout(historyDebounceTimer);
    if (resizeObserver) resizeObserver.disconnect();
    window.removeEventListener('resize', onWinResize);
    unbindGestures();
    for (const u of createdObjectUrls) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // تجاهل
      }
    }
    delete document.body.dataset.designerLock;
    setFullscreenMode(false);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderDesignerView;

// === END OF js/views/designer/designer.js ===
