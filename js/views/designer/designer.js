// =============================================================================
// شاشة «استوديو مونتاج الصور الاحترافي» — استوديو حجرية برس (Hujariya Press)
// تحريك ولمس حر داخل الصورة بأي مكان + تكبير بإصبعين + مغناطيس التوسيط + تراجع/إعادة
// فلاتر صور احترافية + عناوين متعددة حرة + شعار موقع مستقل + سحب خبر جاهز + قوالب JSON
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
import { clearAdaptiveDock, setAdaptiveDock } from '../../shell/dock.js';

const DOCK_ID = 'designer';
const SAVED_PROJECTS_KEY = 'hp_designer_projects_v1';
const MAX_HISTORY_STEPS = 35;
const MAX_SAVED_PROJECTS = 18;

const TEXT_SWATCHES = Object.freeze([
  '#ffffff',
  '#1e161d',
  '#ffe4e6',
  '#fef08a',
  '#f43f5e',
  '#38bdf8',
]);

const ACCENT_SWATCHES = Object.freeze([
  '#d91b3e',
  '#f43f5e',
  '#0f766e',
  '#1d4ed8',
  '#b45309',
  '#1e161d',
]);

const PILL_BG_SWATCHES = Object.freeze([
  { id: 'none', label: 'بلا', css: '' },
  { id: 'rgba(20,12,18,0.74)', label: 'داكن', css: 'rgba(20,12,18,0.82)' },
  { id: 'rgba(217,27,62,0.9)', label: 'قرمزي', css: '#d91b3e' },
  { id: 'rgba(255,255,255,0.9)', label: 'أبيض', css: '#ffffff' },
  { id: 'rgba(15,118,110,0.9)', label: 'زمردي', css: '#0f766e' },
  { id: 'rgba(180,83,9,0.9)', label: 'ذهبي', css: '#b45309' },
]);

const BG_GRADIENT_PRESETS = Object.freeze([
  { label: 'قرمزي ليلي', start: '#16080f', end: '#470618', text: '#ffffff' },
  { label: 'نهاري وردي', start: '#ffffff', end: '#ffe4e6', text: '#1e161d' },
  { label: 'كحلي إخباري', start: '#0f172a', end: '#1e3a8a', text: '#ffffff' },
  { label: 'زمردي ميداني', start: '#042f2e', end: '#0f766e', text: '#ffffff' },
  { label: 'فحمي أنيق', start: '#18181b', end: '#3f3f46', text: '#ffffff' },
  { label: 'رملي دافئ', start: '#fffbeb', end: '#fde68a', text: '#1e161d' },
]);

const QUICK_POSITIONS = Object.freeze([
  { label: 'أعلى يمين', x: 88, y: 12 },
  { label: 'أعلى وسط', x: 50, y: 12 },
  { label: 'أعلى يسار', x: 12, y: 12 },
  { label: 'المنتصف', x: 50, y: 50 },
  { label: 'أسفل يمين', x: 88, y: 74 },
  { label: 'أسفل وسط', x: 50, y: 74 },
  { label: 'أسفل يسار', x: 12, y: 74 },
]);

// =============================================================================
// 1. تحميل التنسيقات، التخزين المحلي للمشاريع، والأدوات المساعدة
// =============================================================================

function ensureDesignerStylesheet() {
  if (document.getElementById('hp-designer-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-designer-css';
  link.rel = 'stylesheet';
  link.href = './css/designer.css';
  document.head.appendChild(link);
}

function cloneEditorState(st) {
  return JSON.parse(JSON.stringify(st));
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function snapToCenter(val, center = 50, threshold = 2.2) {
  return Math.abs(val - center) <= threshold ? center : Math.round(val);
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
// 2. نقطة الدخول الرئيسية لاستوديو مونتاج الصور الاحترافي
// =============================================================================

export async function renderDesignerView(container, params = {}) {
  if (!container) return () => {};
  ensureDesignerStylesheet();
  setFullscreenMode(true);

  let disposed = false;
  let canvasRenderRaf = 0;
  let historyDebounceTimer = null;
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

  // حالة المحرر والصور
  let editorState = buildDefaultEditorStateForTemplate(
    allTemplates.find((t) => t.id === selectedTemplateId) || allTemplates[0],
    {
      title: String(params?.title || ''),
      source: String(params?.source || ''),
    }
  );
  let photoSrc = String(params?.photoUrl || '').trim();
  let photoObjectUrl = '';
  let customLogoObjectUrl = '';

  // سجل التراجع والإعادة (Undo / Redo)
  let historyStack = [cloneEditorState(editorState)];
  let historyIndex = 0;

  // حالة واجهة الاستوديو واللمس
  let activeTab = 'templates'; // templates | text | layers | photo | logo | bg
  let activeLayer = 'headline'; // headline | badge | logo | photo | extra:<id>
  let selectedExtraId = '';
  let smartTouchSelect = true;
  let showGuideGrid = false;
  let stagePinned = true;
  let activeDrawer = ''; // '' | 'news' | 'projects' | 'json'
  let recentPostsCache = null;
  let isLoadingRecentPosts = false;
  let jsonImportDraft = '';
  let jsonPreviewTemplate = null;

  const getSelectedTemplate = () =>
    jsonPreviewTemplate ||
    allTemplates.find((t) => t.id === selectedTemplateId) ||
    allTemplates[0] ||
    BUILTIN_TEMPLATES[0];

  const getLayerDisplayName = (layerKey = activeLayer) => {
    if (layerKey === 'headline') return 'العنوان الرئيسي';
    if (layerKey === 'badge') return 'الشارة (عاجل)';
    if (layerKey === 'logo') return 'شعار الموقع';
    if (layerKey === 'photo') return 'الصورة الخلفية';
    if (layerKey.startsWith('extra:')) {
      const id = layerKey.slice(6);
      const idx = (editorState.extraTitles || []).findIndex((t) => t.id === id);
      return idx >= 0 ? `عنوان إضافي ${idx + 1}` : 'عنوان إضافي';
    }
    return 'طبقة نشطة';
  };

  // تحميل القوالب السحابية بالتوازي دون تعطيل فتح الاستوديو
  listStudioTemplates()
    .then((loaded) => {
      if (disposed || !Array.isArray(loaded) || loaded.length === 0) return;
      allTemplates = loaded;
      templateSearchIndex.updateItems(allTemplates);
      if (!allTemplates.some((t) => t.id === selectedTemplateId)) {
        selectedTemplateId = allTemplates[0].id;
      }
      if (activeTab === 'templates') {
        renderTemplateRailUI();
      }
    })
    .catch(() => {});

  // ===========================================================================
  // 3. سجل التراجع والإعادة + إعادة رسم الـ Canvas عالي الدقة
  // ===========================================================================

  const syncHistoryButtonsUI = () => {
    const undoBtn = container.querySelector('[data-ds-top="undo"]');
    const redoBtn = container.querySelector('[data-ds-top="redo"]');
    if (undoBtn instanceof HTMLButtonElement) undoBtn.disabled = historyIndex <= 0;
    if (redoBtn instanceof HTMLButtonElement) {
      redoBtn.disabled = historyIndex >= historyStack.length - 1;
    }
  };

  const pushHistoryNow = () => {
    if (historyDebounceTimer) {
      window.clearTimeout(historyDebounceTimer);
      historyDebounceTimer = null;
    }
    const snap = cloneEditorState(editorState);
    const currentSnap = historyStack[historyIndex];
    if (currentSnap && JSON.stringify(currentSnap) === JSON.stringify(snap)) {
      return;
    }
    historyStack = historyStack.slice(0, historyIndex + 1);
    historyStack.push(snap);
    if (historyStack.length > MAX_HISTORY_STEPS) {
      historyStack.shift();
    }
    historyIndex = historyStack.length - 1;
    syncHistoryButtonsUI();
  };

  const scheduleHistoryPush = () => {
    if (historyDebounceTimer) window.clearTimeout(historyDebounceTimer);
    historyDebounceTimer = window.setTimeout(() => {
      historyDebounceTimer = null;
      if (!disposed) pushHistoryNow();
    }, 450);
  };

  const handleUndo = () => {
    if (historyIndex <= 0) return;
    historyIndex -= 1;
    editorState = cloneEditorState(historyStack[historyIndex]);
    syncHistoryButtonsUI();
    renderLayerBarUI();
    renderActivePanelUI();
    scheduleCanvasRedraw();
  };

  const handleRedo = () => {
    if (historyIndex >= historyStack.length - 1) return;
    historyIndex += 1;
    editorState = cloneEditorState(historyStack[historyIndex]);
    syncHistoryButtonsUI();
    renderLayerBarUI();
    renderActivePanelUI();
    scheduleCanvasRedraw();
  };

  const scheduleCanvasRedraw = () => {
    if (canvasRenderRaf) window.cancelAnimationFrame(canvasRenderRaf);
    canvasRenderRaf = window.requestAnimationFrame(async () => {
      canvasRenderRaf = 0;
      if (disposed) return;
      const canvas = container.querySelector('#ds-canvas');
      if (!(canvas instanceof HTMLCanvasElement)) return;
      await renderTemplateToCanvas(canvas, getSelectedTemplate(), editorState, photoSrc);
    });
  };

  const updateStageHeaderStatus = () => {
    const statusEl = container.querySelector('[data-ds-drag-status]');
    if (statusEl) {
      statusEl.textContent = `اسحب للتحريك: ${getLayerDisplayName()}`;
    }
    const subEl = container.querySelector('[data-ds-top-sub]');
    if (subEl) {
      subEl.textContent = `${getSelectedTemplate().name} • ${editorState.canvasWidth}×${editorState.canvasHeight}`;
    }
  };

  // ===========================================================================
  // 4. الشريط السفلي المتكيّف (تصدير للدفتر + تحميل PNG + مشاركة + تصفير)
  // ===========================================================================

  const syncAdaptiveDock = () => {
    if (disposed) return;

    setAdaptiveDock({
      id: DOCK_ID,
      layout: 'scroll',
      crimsonTint: true,
      pinnedStart: [
        {
          id: 'exit',
          icon: 'arrow-right',
          title: 'رجوع',
          iconOnly: true,
          variant: 'ghost',
        },
      ],
      items: [
        {
          id: 'download',
          label: 'تحميل',
          icon: 'download',
          variant: 'soft',
          disabled: isBusyExport,
        },
        {
          id: 'share',
          label: 'مشاركة',
          icon: 'share-2',
          variant: 'soft',
          disabled: isBusyExport,
        },
        {
          id: 'save-project',
          icon: 'folder-plus',
          title: 'حفظ كمشروع محلي',
          iconOnly: true,
          variant: 'ghost',
        },
      ],
      pinnedEnd: [
        {
          id: 'send-notebook',
          label: isBusyExport ? 'جارٍ الرفع...' : 'إرسال للدفتر',
          icon: 'send',
          variant: 'primary',
          disabled: isBusyExport,
        },
      ],
      onAction: async (actionId, btn) => {
        if (actionId === 'exit') {
          await goBack('dashboard');
        } else if (actionId === 'download') {
          await handleDownloadDesign(btn);
        } else if (actionId === 'share') {
          await handleShareDesign(btn);
        } else if (actionId === 'save-project') {
          await handleSaveLocalProject();
        } else if (actionId === 'send-notebook') {
          await handleSendToNotebook(btn);
        }
      },
    });
  };

  // ===========================================================================
  // 5. عمليات التصدير (تحميل / مشاركة / رفع لـ R2 وإرسال للدفتر / حفظ مشروع)
  // ===========================================================================

  const handleDownloadDesign = async (triggerBtn = null) => {
    const canvas = container.querySelector('#ds-canvas');
    if (!(canvas instanceof HTMLCanvasElement) || isBusyExport) return;

    isBusyExport = true;
    if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, true, 'تجهيز...');
    syncAdaptiveDock();

    try {
      await renderTemplateToCanvas(canvas, getSelectedTemplate(), editorState, photoSrc);
      await downloadCanvasImage(canvas, editorState.headlineText || getSelectedTemplate().name);
      showToast('تم حفظ التصميم بجودة عالية على جهازك.', { type: 'success' });
    } catch (err) {
      showToast(err?.message || 'تعذّر تحميل التصميم.', { type: 'error' });
    } finally {
      isBusyExport = false;
      if (!disposed) {
        if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, false);
        syncAdaptiveDock();
      }
    }
  };

  const handleShareDesign = async (triggerBtn = null) => {
    const canvas = container.querySelector('#ds-canvas');
    if (!(canvas instanceof HTMLCanvasElement) || isBusyExport) return;

    isBusyExport = true;
    if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, true, 'تجهيز...');
    syncAdaptiveDock();

    try {
      await renderTemplateToCanvas(canvas, getSelectedTemplate(), editorState, photoSrc);
      const res = await shareCanvasImage(canvas, {
        title: editorState.headlineText || ORG_INFO.defaultAuthorName,
        text: editorState.headlineText || '',
        baseName: getSelectedTemplate().name,
      });
      if (res.downloaded) {
        showToast('تم تحميل التصميم لمشاركته من جهازك.', { type: 'info' });
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast(err?.message || 'تعذّرت مشاركة التصميم.', { type: 'error' });
      }
    } finally {
      isBusyExport = false;
      if (!disposed) {
        if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, false);
        syncAdaptiveDock();
      }
    }
  };

  const handleSendToNotebook = async (triggerBtn = null) => {
    const canvas = container.querySelector('#ds-canvas');
    if (!(canvas instanceof HTMLCanvasElement) || isBusyExport) return;

    isBusyExport = true;
    if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, true, 'جارٍ الرفع...');
    syncAdaptiveDock();

    try {
      await renderTemplateToCanvas(canvas, getSelectedTemplate(), editorState, photoSrc);
      const uploaded = await uploadCanvasImage(canvas, {
        folder: 'posts/covers',
        fileName: `${getSelectedTemplate().id || 'design'}.webp`,
        quality: 0.92,
      });
      if (disposed) return;

      const payload = {
        title: editorState.headlineText || '',
        coverImageUrl: uploaded.url,
        coverImageKey: uploaded.key,
        coverImageSha256: uploaded.sha256,
        contextLabel: `صورة جاهزة من استوديو المونتاج (${formatBytesAr(uploaded.size)})`,
      };

      if (typeof appState.setModuleHandoff === 'function') {
        appState.setModuleHandoff('notebook', payload);
      } else if (typeof appState.pushModuleHandoff === 'function') {
        appState.pushModuleHandoff('notebook', payload);
      }

      showToast('تم رفع التصميم إلى R2 وإرساله للدفتر الأبيض.', { type: 'success' });
      await navigateTo('notebook');
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع التصميم وإرساله للدفتر.', {
          type: 'error',
          duration: 5000,
        });
      }
    } finally {
      isBusyExport = false;
      if (!disposed) {
        if (triggerBtn instanceof HTMLButtonElement) setButtonBusy(triggerBtn, false);
        syncAdaptiveDock();
      }
    }
  };

  const handleSaveLocalProject = async () => {
    const defaultName =
      (editorState.headlineText || '').trim().slice(0, 38) ||
      `${getSelectedTemplate().name} (${new Date().toLocaleTimeString('ar-YE', {
        hour: '2-digit',
        minute: '2-digit',
      })})`;

    const name = await promptModal({
      title: 'حفظ مشروع المونتاج على جهازك',
      icon: 'folder-plus',
      label: 'اسم المشروع لاستعادته لاحقاً بكل طبقاته',
      defaultValue: defaultName,
      placeholder: 'مثال: تصميم خبر عاجل — التربة',
      required: true,
      confirmText: 'حفظ المشروع',
      cancelText: 'إلغاء',
    });
    if (!name || disposed) return;

    const projects = readSavedProjects();
    projects.unshift({
      id: `proj-${Date.now().toString(36)}`,
      name: name.trim().slice(0, 60),
      templateId: selectedTemplateId,
      editorState: cloneEditorState(editorState),
      photoUrl: /^https?:\/\//i.test(photoSrc) ? photoSrc : '',
      savedAt: Date.now(),
    });
    writeSavedProjects(projects);
    showToast('تم حفظ المشروع في «مشاريعي المحفوظة» على الجهاز.', { type: 'success' });
    if (activeDrawer === 'projects') renderDrawerOverlayUI();
  };

  // ===========================================================================
  // 6. التحديد الذكي باللمس + السحب الحر في أي مكان + التكبير بإصبعين (Pinch)
  // ===========================================================================

  const activePointers = new Map();
  let dragSession = null;

  const detectHitLayerAt = (nx, ny) => {
    // 1) طبقة شعار الموقع (الأعلى بصرياً)
    if (editorState.showLogo) {
      const lx = Number(editorState.logoXPercent ?? 11);
      const ly = Number(editorState.logoYPercent ?? 10);
      if (Math.hypot(nx - lx, ny - ly) <= 10.5) {
        return 'logo';
      }
    }

    // 2) طبقة العناوين الإضافية المتعددة (من الأحدث للأقدم)
    const extras = Array.isArray(editorState.extraTitles) ? editorState.extraTitles : [];
    for (let i = extras.length - 1; i >= 0; i -= 1) {
      const item = extras[i];
      if (!item || !String(item.text || '').trim()) continue;
      const ex = Number(item.xPercent ?? 50);
      const ey = Number(item.yPercent ?? 44);
      const align = item.align || 'center';
      const centerX = align === 'right' ? ex - 20 : align === 'left' ? ex + 20 : ex;
      if (Math.abs(nx - centerX) <= 26 && ny >= ey - 5 && ny <= ey + 15) {
        selectedExtraId = item.id;
        return `extra:${item.id}`;
      }
    }

    // 3) طبقة الشارة (عاجل / تصريح...)
    if (editorState.showBadge !== false && String(editorState.badgeText || '').trim()) {
      const bx = Number(editorState.badgeXPercent ?? 92);
      const by = Number(editorState.badgeYPercent ?? 6.5);
      const align = editorState.textAlign || 'right';
      const centerX = align === 'right' ? bx - 12 : align === 'left' ? bx + 12 : bx;
      if (Math.abs(nx - centerX) <= 18 && ny >= by - 4 && ny <= by + 13) {
        return 'badge';
      }
    }

    // 4) العنوان الرئيسي
    const hx = Number(editorState.textXPercent ?? 92);
    const hy = Number(editorState.textYPercent ?? 62);
    const hAlign = editorState.textAlign || 'right';
    const hCenterX = hAlign === 'right' ? hx - 34 : hAlign === 'left' ? hx + 34 : hx;
    if (Math.abs(nx - hCenterX) <= 40 && ny >= hy - 4 && ny <= hy + 24) {
      return 'headline';
    }

    // 5) إذا لم يُلمس عنصر نصي مباشر: حرّك الصورة إن وُجدت، وإلا أبقِ الطبقة النشطة
    if (photoSrc && editorState.photoFrame !== 'none') {
      return 'photo';
    }
    return activeLayer;
  };

  const readLayerPosition = (layerKey) => {
    if (layerKey === 'headline') {
      return { x: Number(editorState.textXPercent ?? 92), y: Number(editorState.textYPercent ?? 62) };
    }
    if (layerKey === 'badge') {
      return {
        x: Number(editorState.badgeXPercent ?? 92),
        y: Number(editorState.badgeYPercent ?? 6.5),
      };
    }
    if (layerKey === 'logo') {
      return { x: Number(editorState.logoXPercent ?? 11), y: Number(editorState.logoYPercent ?? 10) };
    }
    if (layerKey === 'photo') {
      return { x: Number(editorState.photoOffsetX ?? 0), y: Number(editorState.photoOffsetY ?? 0) };
    }
    if (layerKey.startsWith('extra:')) {
      const id = layerKey.slice(6);
      const item = (editorState.extraTitles || []).find((t) => t.id === id);
      if (item) return { x: Number(item.xPercent ?? 50), y: Number(item.yPercent ?? 44) };
    }
    return { x: 50, y: 50 };
  };

  const readLayerScale = (layerKey) => {
    if (layerKey === 'photo') return Number(editorState.photoScale ?? 100);
    if (layerKey === 'logo') return Number(editorState.logoSize ?? 108);
    if (layerKey === 'badge') return Number(editorState.badgeScale ?? 100);
    if (layerKey === 'headline') return Number(editorState.fontSize ?? 56);
    if (layerKey.startsWith('extra:')) {
      const id = layerKey.slice(6);
      const item = (editorState.extraTitles || []).find((t) => t.id === id);
      return Number(item?.fontSize ?? 38);
    }
    return 100;
  };

  const syncVisibleRangeValue = (key, val, suffix = '') => {
    const slider = container.querySelector(`input[data-ds-range="${key}"]`);
    if (slider instanceof HTMLInputElement) slider.value = String(val);
    const valSpan = container.querySelector(`[data-ds-val="${key}"]`);
    if (valSpan) valSpan.textContent = `${val}${suffix}`;
  };

  const applyLayerPosition = (layerKey, nextX, nextY) => {
    let snapped = false;
    let outX = nextX;
    let outY = nextY;

    if (layerKey === 'photo') {
      outX = Math.round(clamp(nextX, -100, 100));
      outY = Math.round(clamp(nextY, -100, 100));
      editorState.photoOffsetX = outX;
      editorState.photoOffsetY = outY;
      syncVisibleRangeValue('photoOffsetX', outX);
      syncVisibleRangeValue('photoOffsetY', outY);
    } else if (layerKey === 'headline') {
      outX = snapToCenter(clamp(nextX, 6, 94));
      outY = snapToCenter(clamp(nextY, 8, 86));
      snapped = outX === 50 || outY === 50;
      editorState.textXPercent = outX;
      editorState.textYPercent = outY;
      syncVisibleRangeValue('textXPercent', outX, '%');
      syncVisibleRangeValue('textYPercent', outY, '%');
    } else if (layerKey === 'badge') {
      outX = snapToCenter(clamp(nextX, 5, 95));
      outY = snapToCenter(clamp(nextY, 3, 88));
      snapped = outX === 50 || outY === 50;
      editorState.badgeXPercent = outX;
      editorState.badgeYPercent = outY;
      syncVisibleRangeValue('badgeXPercent', outX, '%');
      syncVisibleRangeValue('badgeYPercent', outY, '%');
    } else if (layerKey === 'logo') {
      outX = snapToCenter(clamp(nextX, 5, 95));
      outY = snapToCenter(clamp(nextY, 5, 95));
      snapped = outX === 50 || outY === 50;
      editorState.logoXPercent = outX;
      editorState.logoYPercent = outY;
      syncVisibleRangeValue('logoXPercent', outX, '%');
      syncVisibleRangeValue('logoYPercent', outY, '%');
    } else if (layerKey.startsWith('extra:')) {
      const id = layerKey.slice(6);
      const item = (editorState.extraTitles || []).find((t) => t.id === id);
      if (item) {
        outX = snapToCenter(clamp(nextX, 5, 95));
        outY = snapToCenter(clamp(nextY, 5, 92));
        snapped = outX === 50 || outY === 50;
        item.xPercent = outX;
        item.yPercent = outY;
        syncVisibleRangeValue(`extra-x:${id}`, outX, '%');
        syncVisibleRangeValue(`extra-y:${id}`, outY, '%');
      }
    }

    const guide = container.querySelector('[data-ds-guide-grid]');
    if (guide) guide.classList.toggle('is-visible', showGuideGrid || snapped);

    const coordsEl = container.querySelector('[data-ds-drag-coords]');
    if (coordsEl) {
      coordsEl.textContent = `${getLayerDisplayName(layerKey)} • X:${outX}%  Y:${outY}%`;
    }
  };

  const applyLayerScale = (layerKey, nextScaleVal) => {
    let display = '';
    if (layerKey === 'photo') {
      const v = Math.round(clamp(nextScaleVal, 60, 260));
      editorState.photoScale = v;
      syncVisibleRangeValue('photoScale', v, '%');
      display = `${v}%`;
    } else if (layerKey === 'logo') {
      const v = Math.round(clamp(nextScaleVal, 48, 280));
      editorState.logoSize = v;
      syncVisibleRangeValue('logoSize', v, 'px');
      display = `${v}px`;
    } else if (layerKey === 'badge') {
      const v = Math.round(clamp(nextScaleVal, 65, 145));
      editorState.badgeScale = v;
      syncVisibleRangeValue('badgeScale', v, '%');
      display = `${v}%`;
    } else if (layerKey === 'headline') {
      const v = Math.round(clamp(nextScaleVal, 24, 96));
      editorState.fontSize = v;
      syncVisibleRangeValue('fontSize', v, 'px');
      display = `${v}px`;
    } else if (layerKey.startsWith('extra:')) {
      const id = layerKey.slice(6);
      const item = (editorState.extraTitles || []).find((t) => t.id === id);
      if (item) {
        const v = Math.round(clamp(nextScaleVal, 18, 92));
        item.fontSize = v;
        syncVisibleRangeValue(`extra-size:${id}`, v, 'px');
        display = `${v}px`;
      }
    }

    const coordsEl = container.querySelector('[data-ds-drag-coords]');
    if (coordsEl && display) {
      coordsEl.textContent = `حجم ${getLayerDisplayName(layerKey)}: ${display}`;
    }
  };

  const bindCanvasPointerGestures = () => {
    const viewport = container.querySelector('#ds-canvas-viewport');
    const canvas = container.querySelector('#ds-canvas');
    if (!(viewport instanceof HTMLElement) || !(canvas instanceof HTMLCanvasElement)) {
      return () => {};
    }

    const getTwoFingerDist = () => {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return 0;
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    };

    const onPointerDown = (ev) => {
      if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
      ev.preventDefault();
      try {
        viewport.setPointerCapture(ev.pointerId);
      } catch {
        // تجاهل
      }

      activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      if (activePointers.size === 1) {
        const nx = clamp(((ev.clientX - rect.left) / rect.width) * 100, 0, 100);
        const ny = clamp(((ev.clientY - rect.top) / rect.height) * 100, 0, 100);

        if (smartTouchSelect) {
          const detected = detectHitLayerAt(nx, ny);
          if (detected && detected !== activeLayer) {
            activeLayer = detected;
            renderLayerBarUI();
            updateStageHeaderStatus();
          }
        }

        const startPos = readLayerPosition(activeLayer);
        dragSession = {
          mode: 'drag',
          layerKey: activeLayer,
          rect,
          startClientX: ev.clientX,
          startClientY: ev.clientY,
          startX: startPos.x,
          startY: startPos.y,
          moved: false,
        };
        viewport.classList.add('is-dragging');
      } else if (activePointers.size === 2) {
        dragSession = {
          mode: 'pinch',
          layerKey: activeLayer,
          initialDist: Math.max(12, getTwoFingerDist()),
          initialScale: readLayerScale(activeLayer),
          moved: false,
        };
        viewport.classList.add('is-dragging');
      }
    };

    const onPointerMove = (ev) => {
      if (!activePointers.has(ev.pointerId) || !dragSession) return;
      activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

      if (dragSession.mode === 'pinch' && activePointers.size >= 2) {
        const dist = getTwoFingerDist();
        const ratio = dist / dragSession.initialDist;
        dragSession.moved = true;
        applyLayerScale(dragSession.layerKey, dragSession.initialScale * ratio);
        scheduleCanvasRedraw();
        return;
      }

      if (dragSession.mode === 'drag' && activePointers.size === 1) {
        const dxPx = ev.clientX - dragSession.startClientX;
        const dyPx = ev.clientY - dragSession.startClientY;
        if (!dragSession.moved && Math.hypot(dxPx, dyPx) < 3) return;
        dragSession.moved = true;

        const dxPct = (dxPx / dragSession.rect.width) * 100;
        const dyPct = (dyPx / dragSession.rect.height) * 100;
        const factor = dragSession.layerKey === 'photo' ? 1.5 : 1;

        applyLayerPosition(
          dragSession.layerKey,
          dragSession.startX + dxPct * factor,
          dragSession.startY + dyPct * factor
        );
        scheduleCanvasRedraw();
      }
    };

    const finishPointer = (ev) => {
      activePointers.delete(ev.pointerId);
      if (activePointers.size === 0) {
        viewport.classList.remove('is-dragging');
        const guide = container.querySelector('[data-ds-guide-grid]');
        if (guide) guide.classList.toggle('is-visible', showGuideGrid);
        if (dragSession?.moved) {
          pushHistoryNow();
        }
        dragSession = null;
      }
    };

    viewport.addEventListener('pointerdown', onPointerDown);
    viewport.addEventListener('pointermove', onPointerMove);
    viewport.addEventListener('pointerup', finishPointer);
    viewport.addEventListener('pointercancel', finishPointer);

    return () => {
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('pointermove', onPointerMove);
      viewport.removeEventListener('pointerup', finishPointer);
      viewport.removeEventListener('pointercancel', finishPointer);
    };
  };

  // ===========================================================================
  // 7. رسم شريط الطبقات وصفّ القوالب المربعة
  // ===========================================================================

  const renderLayerBarUI = () => {
    const bar = container.querySelector('[data-ds-layer-bar]');
    if (!bar) return;

    const extras = Array.isArray(editorState.extraTitles) ? editorState.extraTitles : [];

    const chips = [
      { key: 'headline', label: 'العنوان', icon: 'type' },
      { key: 'badge', label: 'الشارة', icon: 'zap' },
      { key: 'logo', label: editorState.showLogo ? 'الشعار' : 'الشعار (مخفي)', icon: 'shield' },
      { key: 'photo', label: 'الصورة', icon: 'image' },
      ...extras.map((item, idx) => ({
        key: `extra:${item.id}`,
        label: `عنوان ${idx + 2}`,
        icon: 'heading',
      })),
    ];

    bar.innerHTML = `
      ${chips
        .map(
          (ch) => `
            <button
              type="button"
              class="ds-layer-chip ${activeLayer === ch.key ? 'is-active' : ''}"
              data-ds-select-layer="${escapeAttr(ch.key)}"
            >
              ${iconHtml(ch.icon, 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(ch.label)}</span>
            </button>
          `
        )
        .join('')}
      <button type="button" class="ds-layer-chip is-add" data-ds-action="quick-add-extra">
        ${iconHtml('plus', 'hp-icon hp-icon-sm')}
        <span>عنوان إضافي</span>
      </button>
    `;

    renderIcons(bar);
    updateStageHeaderStatus();
  };

  const renderTemplateRailUI = () => {
    const rail = container.querySelector('[data-ds-tpl-rail]');
    if (!rail) return;

    const results = templateSearchIndex.search(templateQuery);
    if (results.length === 0) {
      rail.innerHTML = `
        <div style="width:100%;padding:14px;text-align:center;color:var(--hp-ink-muted);font-size:0.82rem;">
          لا توجد قوالب مطابقة لعبارة «${escapeHtml(templateQuery)}».
        </div>
      `;
      return;
    }

    rail.innerHTML = results
      .map((tpl) => {
        const isSelected = !jsonPreviewTemplate && tpl.id === selectedTemplateId;
        const gradA = tpl.thumbGradient?.[0] || tpl.theme?.accent || '#d91b3e';
        const gradB = tpl.thumbGradient?.[1] || tpl.theme?.backgroundEnd || '#7a0920';
        const isPinned = Boolean(tpl.adminPinned || tpl.userPinned || tpl.isPinned);

        return `
          <button
            type="button"
            class="ds-tpl-card ${isSelected ? 'is-selected' : ''}"
            data-ds-select-tpl="${escapeAttr(tpl.id)}"
            aria-pressed="${isSelected ? 'true' : 'false'}"
          >
            <span class="ds-tpl-thumb" style="background:linear-gradient(145deg, ${escapeAttr(
              gradA
            )} 0%, ${escapeAttr(gradB)} 100%);">
              ${
                isPinned
                  ? `<span class="ds-tpl-pin">${iconHtml('pin', 'hp-icon hp-icon-sm')}</span>`
                  : ''
              }
              <span class="ds-tpl-tag">${escapeHtml(tpl.category || 'قالب')}</span>
              <span class="ds-tpl-lines" aria-hidden="true"><span></span><span></span></span>
            </span>
            <span class="ds-tpl-name">${escapeHtml(tpl.name)}</span>
          </button>
        `;
      })
      .join('');

    renderIcons(rail);
  };

  // ===========================================================================
  // 8. رسم اللوحة النشطة للأدوات الاحترافية (6 تبويبات متكاملة)
  // ===========================================================================

  const renderActivePanelUI = () => {
    const host = container.querySelector('[data-ds-panel-host]');
    if (!host) return;

    const tpl = getSelectedTemplate();
    const st = editorState;
    const fonts = getAvailableTemplateFonts();
    let html = '';

    // -------------------------------------------------------------------------
    // تبويب 1: القوالب والمقاسات واستيراد/تصدير قوالب JSON
    // -------------------------------------------------------------------------
    if (activeTab === 'templates') {
      html = `
        <section class="ds-panel">
          <div class="ds-panel-head">
            <h2 class="ds-panel-title">
              ${iconHtml('layout-template', 'hp-icon hp-icon-sm')}
              <span>مكتبة القوالب والبحث الذكي</span>
            </h2>
            <button type="button" class="ds-chip" data-ds-drawer="json">
              ${iconHtml('code-2', 'hp-icon hp-icon-sm')}
              <span>قوالب JSON / Gemini</span>
            </button>
          </div>

          <div class="ds-search-wrap">
            <span class="ds-search-icon">${iconHtml('search', 'hp-icon hp-icon-sm')}</span>
            <input
              id="ds-tpl-search"
              type="search"
              class="ds-search-input"
              value="${escapeAttr(templateQuery)}"
              placeholder="ابحث بذكاء: عاجل، تصريح، تقرير، ميداني، بيان..."
              autocomplete="off"
            >
            ${
              templateQuery
                ? `<button type="button" class="ds-search-clear" data-ds-action="clear-tpl-search" aria-label="مسح البحث">${iconHtml(
                    'x',
                    'hp-icon hp-icon-sm'
                  )}</button>`
                : ''
            }
          </div>

          <div class="ds-tpl-rail" data-ds-tpl-rail></div>

          <div class="ds-divider"></div>

          <div class="ds-field">
            <span class="ds-label">
              ${iconHtml('maximize-2', 'hp-icon hp-icon-sm')}
              <span>مقاس التصميم (الأبعاد القياسية)</span>
            </span>
            <div class="ds-chips-row">
              ${CANVAS_SIZE_PRESETS.map((sz) => {
                const isCur = st.canvasWidth === sz.width && st.canvasHeight === sz.height;
                return `
                  <button
                    type="button"
                    class="ds-chip ${isCur ? 'is-active' : ''}"
                    data-ds-size="${sz.width}x${sz.height}"
                  >
                    ${escapeHtml(sz.label)}
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          <div class="ds-chips-row">
            <button type="button" class="ds-chip" data-ds-action="pin-current-tpl">
              ${iconHtml('pin', 'hp-icon hp-icon-sm')}
              <span>${tpl.userPinned ? 'إلغاء تثبيت القالب عندي' : 'تثبيت القالب عندي'}</span>
            </button>
            <button type="button" class="ds-chip" data-ds-action="reset-current-tpl">
              ${iconHtml('rotate-ccw', 'hp-icon hp-icon-sm')}
              <span>إعادة ضبط القالب</span>
            </button>
            ${
              canManageCloudTemplates && tpl.source === 'custom'
                ? `
                  <button type="button" class="ds-chip" style="color:var(--hp-danger);" data-ds-action="delete-cloud-tpl">
                    ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                    <span>حذف القالب السحابي</span>
                  </button>
                `
                : ''
            }
          </div>
        </section>
      `;
    }

    // -------------------------------------------------------------------------
    // تبويب 2: العنوان الرئيسي والطباعة والموضع الدقيق
    // -------------------------------------------------------------------------
    else if (activeTab === 'text') {
      html = `
        <section class="ds-panel">
          <div class="ds-panel-head">
            <h2 class="ds-panel-title">
              ${iconHtml('type', 'hp-icon hp-icon-sm')}
              <span>العنوان الرئيسي والطباعة</span>
            </h2>
            <button type="button" class="ds-chip" data-ds-drawer="news">
              ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
              <span>سحب من خبر</span>
            </button>
          </div>

          <div class="ds-field">
            <label class="ds-label" for="ds-headline">نص العنوان الرئيسي</label>
            <textarea
              id="ds-headline"
              class="ds-textarea"
              rows="2"
              placeholder="اكتب عنوان التصميم هنا (يدعم عدة أسطر)..."
            >${escapeHtml(st.headlineText)}</textarea>
          </div>

          <div class="ds-field">
            <label class="ds-label" for="ds-subtitle">السطر الثانوي / المصدر / اسم المتحدث</label>
            <input
              id="ds-subtitle"
              type="text"
              class="ds-input"
              maxlength="110"
              value="${escapeAttr(st.subtitleText)}"
              placeholder="مثال: متابعة خاصة — تعز"
            >
          </div>

          <div class="ds-two-cols">
            <div class="ds-field">
              <label class="ds-label" for="ds-font">الخط العربي</label>
              <select id="ds-font" class="ds-select">
                ${fonts
                  .map(
                    (f) =>
                      `<option value="${escapeAttr(f.id)}" ${
                        f.id === st.fontFamily ? 'selected' : ''
                      }>${escapeHtml(f.label)}</option>`
                  )
                  .join('')}
              </select>
            </div>

            <div class="ds-field">
              <span class="ds-label">محاذاة النص</span>
              <div class="ds-chips-row">
                ${[
                  { id: 'right', icon: 'align-right' },
                  { id: 'center', icon: 'align-center' },
                  { id: 'left', icon: 'align-left' },
                ]
                  .map(
                    (al) => `
                      <button
                        type="button"
                        class="ds-chip ${st.textAlign === al.id ? 'is-active' : ''}"
                        data-ds-align="${al.id}"
                        style="flex:1;"
                      >
                        ${iconHtml(al.icon, 'hp-icon hp-icon-sm')}
                      </button>
                    `
                  )
                  .join('')}
              </div>
            </div>
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>حجم الخط</span>
                <span class="ds-range-val" data-ds-val="fontSize">${st.fontSize}px</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="fontSize" min="24" max="96" value="${st.fontSize}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>تباعد الأسطر</span>
                <span class="ds-range-val" data-ds-val="headlineLineHeight">${st.headlineLineHeight}</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="headlineLineHeight" min="1.1" max="1.9" step="0.04" value="${st.headlineLineHeight}">
            </div>
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>موضع أفقي (X)</span>
                <span class="ds-range-val" data-ds-val="textXPercent">${st.textXPercent}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="textXPercent" min="6" max="94" value="${st.textXPercent}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>موضع عمودي (Y)</span>
                <span class="ds-range-val" data-ds-val="textYPercent">${st.textYPercent}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="textYPercent" min="8" max="86" value="${st.textYPercent}">
            </div>
          </div>

          <div class="ds-range-row">
            <div class="ds-range-head">
              <span>تحديد حواف الحروف (Stroke)</span>
              <span class="ds-range-val" data-ds-val="headlineStroke">${st.headlineStroke}</span>
            </div>
            <input type="range" class="ds-range" data-ds-range="headlineStroke" min="0" max="6" step="0.5" value="${st.headlineStroke}">
          </div>

          <div class="ds-two-cols">
            <div class="ds-field">
              <span class="ds-label">لون النص</span>
              <div class="ds-swatches">
                ${TEXT_SWATCHES.map(
                  (hex) => `
                    <button type="button" class="ds-swatch ${
                      st.textColor === hex ? 'is-active' : ''
                    }" style="background:${hex};" data-ds-color="textColor:${hex}"></button>
                  `
                ).join('')}
                <input type="color" class="ds-color-picker" data-ds-color-input="textColor" value="${escapeAttr(
                  st.textColor
                )}" aria-label="لون نص مخصص">
              </div>
            </div>

            <div class="ds-field">
              <span class="ds-label">اللون البارز والشارة</span>
              <div class="ds-swatches">
                ${ACCENT_SWATCHES.map(
                  (hex) => `
                    <button type="button" class="ds-swatch ${
                      st.accentColor === hex ? 'is-active' : ''
                    }" style="background:${hex};" data-ds-color="accentColor:${hex}"></button>
                  `
                ).join('')}
                <input type="color" class="ds-color-picker" data-ds-color-input="accentColor" value="${escapeAttr(
                  st.accentColor
                )}" aria-label="لون بارز مخصص">
              </div>
            </div>
          </div>

          <div class="ds-field">
            <span class="ds-label">خلفية كبسولية خلف العنوان</span>
            <div class="ds-swatches">
              ${PILL_BG_SWATCHES.map(
                (p) => `
                  <button
                    type="button"
                    class="ds-swatch ${p.id === 'none' ? 'is-none' : ''} ${
                  st.headlineBgColor === p.id ? 'is-active' : ''
                }"
                    style="${p.css ? `background:${p.css};` : ''}"
                    data-ds-color="headlineBgColor:${escapeAttr(p.id)}"
                    title="${escapeAttr(p.label)}"
                  ></button>
                `
              ).join('')}
              <button type="button" class="ds-chip ${
                st.showAccentBar ? 'is-active' : ''
              }" data-ds-toggle="showAccentBar">
                <span>شريط جانبي</span>
              </button>
            </div>
          </div>

          <div class="ds-field">
            <span class="ds-label">نقل سريع لموضع العنوان</span>
            <div class="ds-chips-row">
              ${QUICK_POSITIONS.map(
                (pos) => `
                  <button type="button" class="ds-chip" data-ds-quick-pos="headline:${pos.x}:${pos.y}">
                    ${escapeHtml(pos.label)}
                  </button>
                `
              ).join('')}
            </div>
          </div>
        </section>
      `;
    }

    // -------------------------------------------------------------------------
    // تبويب 3: العناوين المتعددة الحرة + تخصيص الشارة الفخمة (عاجل)
    // -------------------------------------------------------------------------
    else if (activeTab === 'layers') {
      const extras = Array.isArray(st.extraTitles) ? st.extraTitles : [];

      html = `
        <section class="ds-panel">
          <div class="ds-panel-head">
            <h2 class="ds-panel-title">
              ${iconHtml('layers', 'hp-icon hp-icon-sm')}
              <span>العناوين الإضافية المتعددة (${extras.length})</span>
            </h2>
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-ds-action="add-extra-title">
              ${iconHtml('plus', 'hp-icon hp-icon-sm')}
              <span>إضافة عنوان جديد</span>
            </button>
          </div>

          ${
            extras.length === 0
              ? `
                <div style="padding:14px;border-radius:15px;background:var(--hp-rose-50);border:1px dashed rgba(225,29,72,0.24);text-align:center;font-size:0.82rem;color:var(--hp-ink-secondary);">
                  يمكنك إضافة عدة عناوين وتسميات إضافية وتحريك كل عنوان بحرية باللمس داخل الصورة.
                </div>
              `
              : extras
                  .map((item, idx) => {
                    const isSel = activeLayer === `extra:${item.id}`;
                    return `
                      <div class="ds-extra-title-card ${isSel ? 'is-selected' : ''}">
                        <div class="ds-extra-head">
                          <button type="button" class="ds-chip ${
                            isSel ? 'is-active' : ''
                          }" data-ds-select-layer="extra:${escapeAttr(item.id)}">
                            ${iconHtml('move', 'hp-icon hp-icon-sm')}
                            <span>عنوان إضافي ${idx + 1} (اضغط للتحريك)</span>
                          </button>
                          <div style="display:flex;gap:5px;">
                            <button type="button" class="ds-icon-btn" style="width:32px;height:32px;" data-ds-extra-dup="${escapeAttr(
                              item.id
                            )}" title="تكرار">${iconHtml('copy', 'hp-icon hp-icon-sm')}</button>
                            <button type="button" class="ds-icon-btn" style="width:32px;height:32px;color:var(--hp-danger);" data-ds-extra-del="${escapeAttr(
                              item.id
                            )}" title="حذف">${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>
                          </div>
                        </div>

                        <textarea
                          class="ds-textarea"
                          rows="2"
                          data-ds-extra-text="${escapeAttr(item.id)}"
                          placeholder="اكتب نص العنوان الإضافي..."
                        >${escapeHtml(item.text)}</textarea>

                        <div class="ds-two-cols">
                          <div class="ds-field">
                            <label class="ds-label">الخط</label>
                            <select class="ds-select" data-ds-extra-font="${escapeAttr(item.id)}">
                              ${fonts
                                .map(
                                  (f) =>
                                    `<option value="${escapeAttr(f.id)}" ${
                                      f.id === item.fontFamily ? 'selected' : ''
                                    }>${escapeHtml(f.label)}</option>`
                                )
                                .join('')}
                            </select>
                          </div>

                          <div class="ds-range-row">
                            <div class="ds-range-head">
                              <span>الحجم</span>
                              <span class="ds-range-val" data-ds-val="extra-size:${escapeAttr(
                                item.id
                              )}">${item.fontSize}px</span>
                            </div>
                            <input type="range" class="ds-range" data-ds-range="extra-size:${escapeAttr(
                              item.id
                            )}" min="18" max="92" value="${item.fontSize}">
                          </div>
                        </div>

                        <div class="ds-two-cols">
                          <div class="ds-range-row">
                            <div class="ds-range-head">
                              <span>موضع أفقي X</span>
                              <span class="ds-range-val" data-ds-val="extra-x:${escapeAttr(
                                item.id
                              )}">${item.xPercent}%</span>
                            </div>
                            <input type="range" class="ds-range" data-ds-range="extra-x:${escapeAttr(
                              item.id
                            )}" min="5" max="95" value="${item.xPercent}">
                          </div>

                          <div class="ds-range-row">
                            <div class="ds-range-head">
                              <span>موضع عمودي Y</span>
                              <span class="ds-range-val" data-ds-val="extra-y:${escapeAttr(
                                item.id
                              )}">${item.yPercent}%</span>
                            </div>
                            <input type="range" class="ds-range" data-ds-range="extra-y:${escapeAttr(
                              item.id
                            )}" min="5" max="92" value="${item.yPercent}">
                          </div>
                        </div>

                        <div class="ds-range-row">
                          <div class="ds-range-head">
                            <span>تدوير مائل</span>
                            <span class="ds-range-val" data-ds-val="extra-rot:${escapeAttr(
                              item.id
                            )}">${item.rotation || 0}°</span>
                          </div>
                          <input type="range" class="ds-range" data-ds-range="extra-rot:${escapeAttr(
                            item.id
                          )}" min="-30" max="30" value="${item.rotation || 0}">
                        </div>

                        <div class="ds-two-cols">
                          <div class="ds-field">
                            <span class="ds-label">لون النص</span>
                            <div class="ds-swatches">
                              ${TEXT_SWATCHES.slice(0, 5)
                                .map(
                                  (hex) => `
                                    <button type="button" class="ds-swatch ${
                                      item.color === hex ? 'is-active' : ''
                                    }" style="background:${hex};" data-ds-extra-color="${escapeAttr(
                                    item.id
                                  )}:${hex}"></button>
                                  `
                                )
                                .join('')}
                            </div>
                          </div>

                          <div class="ds-field">
                            <span class="ds-label">خلفية العنوان</span>
                            <div class="ds-swatches">
                              ${PILL_BG_SWATCHES.slice(0, 5)
                                .map(
                                  (p) => `
                                    <button type="button" class="ds-swatch ${
                                      p.id === 'none' ? 'is-none' : ''
                                    } ${
                                    item.bgColor === p.id ? 'is-active' : ''
                                  }" style="${
                                    p.css ? `background:${p.css};` : ''
                                  }" data-ds-extra-bg="${escapeAttr(item.id)}:${escapeAttr(
                                    p.id
                                  )}"></button>
                                  `
                                )
                                .join('')}
                            </div>
                          </div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
          }
        </section>

        <section class="ds-panel">
          <div class="ds-panel-head">
            <h2 class="ds-panel-title">
              ${iconHtml('zap', 'hp-icon hp-icon-sm')}
              <span>شارة الخبر (عاجل / تصريح / خاص)</span>
            </h2>
            <button type="button" class="ds-chip ${
              st.showBadge ? 'is-active' : ''
            }" data-ds-toggle="showBadge">
              <span>${st.showBadge ? 'ظاهرة' : 'مخفية'}</span>
            </button>
          </div>

          <div class="ds-field">
            <label class="ds-label" for="ds-badge-text">نص الشارة (عدّله حسب الموقف)</label>
            <input
              id="ds-badge-text"
              type="text"
              class="ds-input"
              maxlength="42"
              value="${escapeAttr(st.badgeText)}"
              placeholder="عاجل / هام / تصريح خاص / مباشر"
            >
          </div>

          <div class="ds-chips-row">
            ${[
              { id: 'breaking', label: 'طراز عاجل فخم' },
              { id: 'editorial', label: 'طراز تحريري' },
              { id: 'auto', label: 'تلقائي حسب النص' },
            ]
              .map(
                (b) => `
                  <button type="button" class="ds-chip ${
                    st.badgeStyle === b.id ? 'is-active' : ''
                  }" data-ds-badge-style="${b.id}">
                    ${escapeHtml(b.label)}
                  </button>
                `
              )
              .join('')}
          </div>

          <div class="ds-range-row">
            <div class="ds-range-head">
              <span>حجم الشارة</span>
              <span class="ds-range-val" data-ds-val="badgeScale">${st.badgeScale}%</span>
            </div>
            <input type="range" class="ds-range" data-ds-range="badgeScale" min="65" max="145" value="${st.badgeScale}">
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>موضع الشارة X</span>
                <span class="ds-range-val" data-ds-val="badgeXPercent">${st.badgeXPercent}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="badgeXPercent" min="5" max="95" value="${st.badgeXPercent}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>موضع الشارة Y</span>
                <span class="ds-range-val" data-ds-val="badgeYPercent">${st.badgeYPercent}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="badgeYPercent" min="3" max="88" value="${st.badgeYPercent}">
            </div>
          </div>
        </section>
      `;
    }

    // -------------------------------------------------------------------------
    // تبويب 4: استوديو الصورة والفلاتر الاحترافية (Photoshop Suite)
    // -------------------------------------------------------------------------
    else if (activeTab === 'photo') {
      html = `
        <section class="ds-panel">
          <div class="ds-panel-head">
            <h2 class="ds-panel-title">
              ${iconHtml('image', 'hp-icon hp-icon-sm')}
              <span>الصورة والإطار والتحريك</span>
            </h2>
            <div style="display:flex;gap:6px;">
              <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-ds-action="pick-photo">
                ${iconHtml('image-plus', 'hp-icon hp-icon-sm')}
                <span>${photoSrc ? 'تغيير الصورة' : 'رفع صورة'}</span>
              </button>
              ${
                photoSrc
                  ? `<button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-ds-action="clear-photo">${iconHtml(
                      'trash-2',
                      'hp-icon hp-icon-sm'
                    )}</button>`
                  : ''
              }
            </div>
          </div>

          <div class="ds-field">
            <span class="ds-label">شكل إطار الصورة</span>
            <div class="ds-chips-row">
              ${[
                { id: 'full', label: 'ملء التصميم' },
                { id: 'top-card', label: 'بطاقة علوية' },
                { id: 'framed', label: 'إطار منحني' },
                { id: 'circle', label: 'دائري للشخصيات' },
                { id: 'none', label: 'بدون صورة' },
              ]
                .map(
                  (fr) => `
                    <button type="button" class="ds-chip ${
                      st.photoFrame === fr.id ? 'is-active' : ''
                    }" data-ds-frame="${fr.id}">
                      ${escapeHtml(fr.label)}
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>التكبير والزوم</span>
                <span class="ds-range-val" data-ds-val="photoScale">${st.photoScale}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoScale" min="60" max="260" value="${st.photoScale}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>تدوير الصورة</span>
                <span class="ds-range-val" data-ds-val="photoRotation">${st.photoRotation}°</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoRotation" min="-45" max="45" value="${st.photoRotation}">
            </div>
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>إزاحة أفقية</span>
                <span class="ds-range-val" data-ds-val="photoOffsetX">${st.photoOffsetX}</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoOffsetX" min="-100" max="100" value="${st.photoOffsetX}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>إزاحة عمودية</span>
                <span class="ds-range-val" data-ds-val="photoOffsetY">${st.photoOffsetY}</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoOffsetY" min="-100" max="100" value="${st.photoOffsetY}">
            </div>
          </div>

          <div class="ds-chips-row">
            <button type="button" class="ds-chip ${
              st.photoFlipX ? 'is-active' : ''
            }" data-ds-toggle="photoFlipX">
              ${iconHtml('flip-horizontal-2', 'hp-icon hp-icon-sm')}
              <span>قلب أفقي</span>
            </button>
            <button type="button" class="ds-chip ${
              st.photoFlipY ? 'is-active' : ''
            }" data-ds-toggle="photoFlipY">
              ${iconHtml('flip-vertical-2', 'hp-icon hp-icon-sm')}
              <span>قلب عمودي</span>
            </button>
            <button type="button" class="ds-chip" data-ds-action="reset-photo-adjust">
              ${iconHtml('rotate-ccw', 'hp-icon hp-icon-sm')}
              <span>تصفير الصورة والفلاتر</span>
            </button>
          </div>
        </section>

        <section class="ds-panel">
          <div class="ds-panel-head">
            <h2 class="ds-panel-title">
              ${iconHtml('wand-2', 'hp-icon hp-icon-sm')}
              <span>فلاتر ومعالجة الألوان (احترافي)</span>
            </h2>
          </div>

          <div class="ds-preset-rail">
            ${PHOTO_FILTER_PRESETS.map(
              (pr) => `
                <button type="button" class="ds-preset-btn ${
                  st.photoFilterPreset === pr.id ? 'is-active' : ''
                }" data-ds-filter-preset="${escapeAttr(pr.id)}">
                  ${escapeHtml(pr.label)}
                </button>
              `
            ).join('')}
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>الإضاءة (Brightness)</span>
                <span class="ds-range-val" data-ds-val="photoBrightness">${st.photoBrightness}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoBrightness" min="40" max="175" value="${st.photoBrightness}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>التباين (Contrast)</span>
                <span class="ds-range-val" data-ds-val="photoContrast">${st.photoContrast}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoContrast" min="50" max="185" value="${st.photoContrast}">
            </div>
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>تشبّع الألوان</span>
                <span class="ds-range-val" data-ds-val="photoSaturation">${st.photoSaturation}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoSaturation" min="0" max="200" value="${st.photoSaturation}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>تعتيم الحواف (Vignette)</span>
                <span class="ds-range-val" data-ds-val="photoVignette">${st.photoVignette}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoVignette" min="0" max="85" value="${st.photoVignette}">
            </div>
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>أبيض وأسود</span>
                <span class="ds-range-val" data-ds-val="photoGrayscale">${st.photoGrayscale}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoGrayscale" min="0" max="100" value="${st.photoGrayscale}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>دفء سينمائي (Sepia)</span>
                <span class="ds-range-val" data-ds-val="photoSepia">${st.photoSepia}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="photoSepia" min="0" max="100" value="${st.photoSepia}">
            </div>
          </div>

          <div class="ds-range-row">
            <div class="ds-range-head">
              <span>ضبابية الخلفية (Blur)</span>
              <span class="ds-range-val" data-ds-val="photoBlur">${st.photoBlur}px</span>
            </div>
            <input type="range" class="ds-range" data-ds-range="photoBlur" min="0" max="14" step="0.5" value="${st.photoBlur}">
          </div>
        </section>
      `;
    }

    // -------------------------------------------------------------------------
    // تبويب 5: طبقة شعار الموقع المستقل + شريط الهوية السفلي
    // -------------------------------------------------------------------------
    else if (activeTab === 'logo') {
      html = `
        <section class="ds-panel">
          <div class="ds-panel-head">
            <h2 class="ds-panel-title">
              ${iconHtml('shield', 'hp-icon hp-icon-sm')}
              <span>طبقة شعار الموقع المستقل</span>
            </h2>
            <button type="button" class="ds-chip ${
              st.showLogo ? 'is-active' : ''
            }" data-ds-toggle="showLogo">
              <span>${st.showLogo ? 'الشعار مفعّل' : 'إظهار الشعار'}</span>
            </button>
          </div>

          <div class="ds-chips-row">
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-ds-action="pick-logo">
              ${iconHtml('upload', 'hp-icon hp-icon-sm')}
              <span>رفع شعار شفاف من الجهاز</span>
            </button>
            <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-ds-action="reset-logo">
              ${iconHtml('rotate-ccw', 'hp-icon hp-icon-sm')}
              <span>الشعار الافتراضي</span>
            </button>
          </div>

          <div class="ds-field">
            <span class="ds-label">شكل إطار الشعار</span>
            <div class="ds-chips-row">
              ${[
                { id: 'none', label: 'حر شفاف بلا إطار' },
                { id: 'rounded', label: 'بطاقة زجاجية منحنية' },
                { id: 'circle', label: 'إطار دائري' },
              ]
                .map(
                  (sh) => `
                    <button type="button" class="ds-chip ${
                      st.logoShape === sh.id ? 'is-active' : ''
                    }" data-ds-logo-shape="${sh.id}">
                      ${escapeHtml(sh.label)}
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>حجم الشعار</span>
                <span class="ds-range-val" data-ds-val="logoSize">${st.logoSize}px</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="logoSize" min="48" max="280" value="${st.logoSize}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>الشفافية</span>
                <span class="ds-range-val" data-ds-val="logoOpacity">${st.logoOpacity}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="logoOpacity" min="15" max="100" value="${st.logoOpacity}">
            </div>
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>موضع الشعار X</span>
                <span class="ds-range-val" data-ds-val="logoXPercent">${st.logoXPercent}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="logoXPercent" min="5" max="95" value="${st.logoXPercent}">
            </div>

            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>موضع الشعار Y</span>
                <span class="ds-range-val" data-ds-val="logoYPercent">${st.logoYPercent}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="logoYPercent" min="5" max="95" value="${st.logoYPercent}">
            </div>
          </div>

          <div class="ds-field">
            <span class="ds-label">وضع سريع في الزوايا</span>
            <div class="ds-chips-row">
              ${[
                { label: 'أعلى يسار', x: 11, y: 10 },
                { label: 'أعلى يمين', x: 89, y: 10 },
                { label: 'أعلى وسط', x: 50, y: 10 },
                { label: 'أسفل يسار', x: 11, y: 84 },
                { label: 'أسفل يمين', x: 89, y: 84 },
              ]
                .map(
                  (c) => `
                    <button type="button" class="ds-chip" data-ds-quick-pos="logo:${c.x}:${c.y}">
                      ${escapeHtml(c.label)}
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>
        </section>

        <section class="ds-panel">
          <div class="ds-panel-head">
            <h2 class="ds-panel-title">
              ${iconHtml('award', 'hp-icon hp-icon-sm')}
              <span>شريط الهوية السفلي</span>
            </h2>
            <button type="button" class="ds-chip ${
              st.showBrandBar ? 'is-active' : ''
            }" data-ds-toggle="showBrandBar">
              <span>${st.showBrandBar ? 'ظاهر' : 'مخفي'}</span>
            </button>
          </div>

          <div class="ds-chips-row">
            ${[
              { id: 'strip', label: 'شريط عريض' },
              { id: 'pill', label: 'كبسولة وسطية' },
              { id: 'minimal', label: 'توقيع بسيط' },
            ]
              .map(
                (bs) => `
                  <button type="button" class="ds-chip ${
                    st.brandBarStyle === bs.id ? 'is-active' : ''
                  }" data-ds-brand-style="${bs.id}">
                    ${escapeHtml(bs.label)}
                  </button>
                `
              )
              .join('')}
          </div>

          <div class="ds-field">
            <label class="ds-label" for="ds-brand-text">تخصيص نص الشريط السفلي (اختياري)</label>
            <input
              id="ds-brand-text"
              type="text"
              class="ds-input"
              maxlength="48"
              value="${escapeAttr(st.brandBarText)}"
              placeholder="الافتراضي: ${escapeAttr(ORG_INFO.defaultAuthorName)}"
            >
          </div>
        </section>
      `;
    }

    // -------------------------------------------------------------------------
    // تبويب 6: الخلفية المتدرجة وطبقة التعتيم لوضوح النصوص
    // -------------------------------------------------------------------------
    else if (activeTab === 'bg') {
      html = `
        <section class="ds-panel">
          <div class="ds-panel-head">
            <h2 class="ds-panel-title">
              ${iconHtml('palette', 'hp-icon hp-icon-sm')}
              <span>الخلفية المتدرجة والألوان</span>
            </h2>
          </div>

          <div class="ds-chips-row">
            ${BG_GRADIENT_PRESETS.map(
              (g, idx) => `
                <button type="button" class="ds-chip" data-ds-bg-preset="${idx}">
                  <span style="width:14px;height:14px;border-radius:50%;background:linear-gradient(135deg,${g.start},${g.end});border:1px solid rgba(0,0,0,0.2);"></span>
                  <span>${escapeHtml(g.label)}</span>
                </button>
              `
            ).join('')}
          </div>

          <div class="ds-two-cols">
            <div class="ds-field">
              <span class="ds-label">لون بداية التدرّج</span>
              <input type="color" class="ds-color-picker" style="width:100%;height:38px;" data-ds-color-input="bgColorStart" value="${escapeAttr(
                st.bgColorStart
              )}">
            </div>

            <div class="ds-field">
              <span class="ds-label">لون نهاية التدرّج</span>
              <input type="color" class="ds-color-picker" style="width:100%;height:38px;" data-ds-color-input="bgColorEnd" value="${escapeAttr(
                st.bgColorEnd
              )}">
            </div>
          </div>

          <div class="ds-range-row">
            <div class="ds-range-head">
              <span>زاوية التدرّج</span>
              <span class="ds-range-val" data-ds-val="bgAngle">${st.bgAngle}°</span>
            </div>
            <input type="range" class="ds-range" data-ds-range="bgAngle" min="0" max="360" value="${st.bgAngle}">
          </div>

          <div class="ds-divider"></div>

          <div class="ds-field">
            <span class="ds-label">نمط طبقة التعتيم فوق الصورة</span>
            <div class="ds-chips-row">
              ${[
                { id: 'bottom-gradient', label: 'تدرّج سفلي' },
                { id: 'top-bottom', label: 'علوي وسفلي' },
                { id: 'full-tint', label: 'تعتيم شامل' },
                { id: 'none', label: 'بدون تعتيم' },
              ]
                .map(
                  (ov) => `
                    <button type="button" class="ds-chip ${
                      st.overlayStyle === ov.id ? 'is-active' : ''
                    }" data-ds-overlay-style="${ov.id}">
                      ${escapeHtml(ov.label)}
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>

          <div class="ds-two-cols">
            <div class="ds-range-row">
              <div class="ds-range-head">
                <span>قوة التعتيم</span>
                <span class="ds-range-val" data-ds-val="overlayOpacity">${st.overlayOpacity}%</span>
              </div>
              <input type="range" class="ds-range" data-ds-range="overlayOpacity" min="0" max="95" value="${st.overlayOpacity}">
            </div>

            <div class="ds-field">
              <span class="ds-label">لون التعتيم</span>
              <input type="color" class="ds-color-picker" style="width:100%;height:34px;" data-ds-color-input="overlayColor" value="${escapeAttr(
                st.overlayColor
              )}">
            </div>
          </div>
        </section>
      `;
    }

    host.innerHTML = html;
    renderIcons(host);

    if (activeTab === 'templates') {
      renderTemplateRailUI();
    }
  };

  // ===========================================================================
  // 9. الأدراج الذكية (سحب خبر جاهز / مشاريعي المحفوظة / قوالب JSON من Gemini)
  // ===========================================================================

  const renderDrawerOverlayUI = () => {
    const host = container.querySelector('[data-ds-drawer-host]');
    if (!host) return;

    if (!activeDrawer) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }

    host.hidden = false;
    let bodyHtml = '';
    let drawerTitle = '';
    let drawerIcon = 'sparkles';

    if (activeDrawer === 'news') {
      drawerTitle = 'سحب عنوان وصورة من خبر جاهز';
      drawerIcon = 'newspaper';

      if (isLoadingRecentPosts) {
        bodyHtml =
          '<div style="padding:20px;text-align:center;color:var(--hp-ink-muted);">جارٍ جلب أحدث المنشورات...</div>';
      } else if (!Array.isArray(recentPostsCache) || recentPostsCache.length === 0) {
        bodyHtml =
          '<div style="padding:18px;text-align:center;color:var(--hp-ink-muted);">لا توجد منشورات متاحة للسحب حالياً.</div>';
      } else {
        bodyHtml = `
          <div class="ds-mini-list">
            ${recentPostsCache
              .slice(0, 14)
              .map(
                (p) => `
                  <div class="ds-mini-row">
                    <div class="ds-mini-row-info">
                      <span class="ds-mini-row-title">${escapeHtml(
                        p.title || 'منشور بدون عنوان'
                      )}</span>
                      <span class="ds-mini-row-meta">${escapeHtml(p.sectionName)} • ${escapeHtml(
                  formatRelativeTimeAr(p.updatedAt || p.createdAt)
                )}</span>
                    </div>
                    <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-ds-pull-post="${escapeAttr(
                      p.id
                    )}">
                      ${iconHtml('download', 'hp-icon hp-icon-sm')}
                      <span>سحب</span>
                    </button>
                  </div>
                `
              )
              .join('')}
          </div>
        `;
      }
    } else if (activeDrawer === 'projects') {
      drawerTitle = 'مشاريعي المحفوظة على هذا الجهاز';
      drawerIcon = 'folder-open';
      const projects = readSavedProjects();

      bodyHtml = `
        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-ds-action="save-project-now">
            ${iconHtml('folder-plus', 'hp-icon hp-icon-sm')}
            <span>حفظ التصميم الحالي كمشروع</span>
          </button>
        </div>
        ${
          projects.length === 0
            ? '<div style="padding:18px;text-align:center;color:var(--hp-ink-muted);">لم تحفظ أي مشاريع تصميم على هذا الجهاز بعد.</div>'
            : `
              <div class="ds-mini-list">
                ${projects
                  .map(
                    (pr) => `
                      <div class="ds-mini-row">
                        <div class="ds-mini-row-info">
                          <span class="ds-mini-row-title">${escapeHtml(pr.name)}</span>
                          <span class="ds-mini-row-meta">${escapeHtml(
                            formatRelativeTimeAr(pr.savedAt)
                          )}</span>
                        </div>
                        <div style="display:flex;gap:6px;">
                          <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-ds-load-proj="${escapeAttr(
                            pr.id
                          )}">فتح</button>
                          <button type="button" class="ds-icon-btn" style="width:34px;height:34px;color:var(--hp-danger);" data-ds-del-proj="${escapeAttr(
                            pr.id
                          )}" aria-label="حذف">${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>
                        </div>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            `
        }
      `;
    } else if (activeDrawer === 'json') {
      drawerTitle = 'مركز قوالب JSON وربط Gemini';
      drawerIcon = 'code-2';

      bodyHtml = `
        <div class="ds-chips-row">
          <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-ds-json-op="copy-prompt">
            ${iconHtml('copy', 'hp-icon hp-icon-sm')}
            <span>نسخ أمر توليد قالب لـ Gemini</span>
          </button>
          <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-ds-json-op="export-current">
            ${iconHtml('file-code-2', 'hp-icon hp-icon-sm')}
            <span>تصدير تصميمي الحالي كـ JSON</span>
          </button>
        </div>

        <div class="ds-field">
          <label class="ds-label" for="ds-json-input">الصق كود القالب (JSON) هنا للمعاينة أو الحفظ</label>
          <textarea
            id="ds-json-input"
            class="ds-textarea"
            rows="6"
            style="font-family:var(--hp-font-mono);font-size:0.78rem;direction:ltr;text-align:left;"
            placeholder='{ "name": "قالب جديد", ... }'
          >${escapeHtml(jsonImportDraft)}</textarea>
        </div>

        <div class="ds-chips-row">
          <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-ds-json-op="preview">
            ${iconHtml('eye', 'hp-icon hp-icon-sm')}
            <span>معاينة فورية على اللوحة</span>
          </button>
          ${
            canManageCloudTemplates
              ? `
                <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-ds-json-op="save-cloud">
                  ${iconHtml('cloud-upload', 'hp-icon hp-icon-sm')}
                  <span>حفظ القالب في السحابة للفريق</span>
                </button>
              `
              : ''
          }
          ${
            jsonPreviewTemplate
              ? `
                <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-ds-json-op="clear-preview">
                  <span>إنهاء المعاينة</span>
                </button>
              `
              : ''
          }
        </div>
      `;
    }

    host.innerHTML = `
      <div class="ds-panel" style="margin:0 12px 12px;border-color:rgba(225,29,72,0.32);box-shadow:0 14px 36px rgba(225,29,72,0.14);">
        <div class="ds-panel-head">
          <h2 class="ds-panel-title">
            ${iconHtml(drawerIcon, 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(drawerTitle)}</span>
          </h2>
          <button type="button" class="ds-icon-btn" data-ds-drawer="close" aria-label="إغلاق">
            ${iconHtml('x', 'hp-icon hp-icon-sm')}
          </button>
        </div>
        ${bodyHtml}
      </div>
    `;
    renderIcons(host);
  };

  // ===========================================================================
  // 10. الرسم الرئيسي لهيكل الاستوديو
  // ===========================================================================

  const renderShell = () => {
    container.innerHTML = `
      <div class="ds-app">
        <header class="ds-topbar">
          <div class="ds-topbar-group" style="min-width:0;">
            <button type="button" class="ds-icon-btn" data-ds-top="exit" aria-label="رجوع">
              ${iconHtml('chevron-right', 'hp-icon')}
            </button>
            <div class="ds-top-title-block">
              <span class="ds-top-title">استوديو مونتاج الصور</span>
              <span class="ds-top-sub" data-ds-top-sub></span>
            </div>
          </div>

          <div class="ds-topbar-group">
            <button type="button" class="ds-icon-btn" data-ds-top="undo" title="تراجع" aria-label="تراجع">
              ${iconHtml('undo-2', 'hp-icon hp-icon-sm')}
            </button>
            <button type="button" class="ds-icon-btn" data-ds-top="redo" title="إعادة" aria-label="إعادة">
              ${iconHtml('redo-2', 'hp-icon hp-icon-sm')}
            </button>
            <button type="button" class="ds-icon-btn" data-ds-drawer="news" title="سحب من خبر" aria-label="سحب من خبر">
              ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
            </button>
            <button type="button" class="ds-icon-btn" data-ds-drawer="projects" title="مشاريعي المحفوظة" aria-label="مشاريعي المحفوظة">
              ${iconHtml('folder-open', 'hp-icon hp-icon-sm')}
            </button>
          </div>
        </header>

        <div data-ds-drawer-host hidden></div>

        <div class="ds-workspace">
          <div class="ds-stage-column ${stagePinned ? 'is-pinned-stage' : ''}" data-ds-stage-col>
            <div class="ds-stage-shell">
              <div class="ds-stage-header">
                <span class="ds-drag-status">
                  ${iconHtml('hand', 'hp-icon hp-icon-sm')}
                  <span data-ds-drag-status></span>
                </span>

                <div class="ds-stage-mini-tools">
                  <button
                    type="button"
                    class="ds-mini-pill-btn ${smartTouchSelect ? 'is-active' : ''}"
                    data-ds-stage-opt="smart-touch"
                    title="التقاط العنصر الملموس تلقائياً"
                  >
                    ${iconHtml('mouse-pointer-click', 'hp-icon hp-icon-sm')}
                    <span>لمس ذكي</span>
                  </button>
                  <button
                    type="button"
                    class="ds-mini-pill-btn ${showGuideGrid ? 'is-active' : ''}"
                    data-ds-stage-opt="grid"
                    title="إظهار خطوط الإرشاد والتوسيط"
                  >
                    ${iconHtml('grid', 'hp-icon hp-icon-sm')}
                  </button>
                  <button
                    type="button"
                    class="ds-mini-pill-btn ${stagePinned ? 'is-active' : ''}"
                    data-ds-stage-opt="pin-stage"
                    title="تثبيت لوحة المعاينة أعلى الشاشة"
                  >
                    ${iconHtml('pin', 'hp-icon hp-icon-sm')}
                  </button>
                </div>
              </div>

              <div id="ds-canvas-viewport" class="ds-canvas-viewport">
                <canvas id="ds-canvas" width="${editorState.canvasWidth}" height="${editorState.canvasHeight}"></canvas>
                <div class="ds-guide-grid ${showGuideGrid ? 'is-visible' : ''}" data-ds-guide-grid>
                  <div class="ds-safe-frame"></div>
                </div>
                <div class="ds-drag-coords" data-ds-drag-coords></div>
              </div>

              <div class="ds-layer-bar" data-ds-layer-bar aria-label="طبقات التصميم القابلة للسحب"></div>
            </div>
          </div>

          <div class="ds-tools-column">
            <nav class="ds-tabs-bar" role="tablist" aria-label="أدوات الاستوديو">
              ${[
                { id: 'templates', label: 'القوالب', icon: 'layout-template' },
                { id: 'text', label: 'النص', icon: 'type' },
                { id: 'layers', label: 'عناوين وشارة', icon: 'layers' },
                { id: 'photo', label: 'الصورة والفلاتر', icon: 'wand-2' },
                { id: 'logo', label: 'الشعار', icon: 'shield' },
                { id: 'bg', label: 'الخلفية', icon: 'palette' },
              ]
                .map(
                  (t) => `
                    <button
                      type="button"
                      role="tab"
                      class="ds-tab-btn ${activeTab === t.id ? 'is-active' : ''}"
                      data-ds-tab="${t.id}"
                      aria-selected="${activeTab === t.id ? 'true' : 'false'}"
                    >
                      ${iconHtml(t.icon, 'hp-icon hp-icon-sm')}
                      <span>${escapeHtml(t.label)}</span>
                    </button>
                  `
                )
                .join('')}
            </nav>

            <div data-ds-panel-host></div>
          </div>
        </div>

        <input type="file" id="ds-photo-file" accept="image/*" hidden>
        <input type="file" id="ds-logo-file" accept="image/*" hidden>
      </div>
    `;

    renderIcons(container);
    syncHistoryButtonsUI();
    renderLayerBarUI();
    renderActivePanelUI();
    renderDrawerOverlayUI();
    scheduleCanvasRedraw();
    syncAdaptiveDock();
  };

  renderShell();
  const unbindCanvasGestures = bindCanvasPointerGestures();

  // ===========================================================================
  // 11. معالجة كافة أحداث التفاعل (إدخال حي، ألوان، شرائط، طبقات، وأدراج)
  // ===========================================================================

  const applyTemplateById = (tplId) => {
    const found = allTemplates.find((t) => t.id === tplId);
    if (!found) return;
    jsonPreviewTemplate = null;
    selectedTemplateId = found.id;

    const preservedHeadline = editorState.headlineText;
    const preservedSubtitle = editorState.subtitleText;
    const preservedLogoShow = editorState.showLogo;
    const preservedLogoSrc = editorState.logoSrc;
    const preservedExtras = editorState.extraTitles || [];

    editorState = buildDefaultEditorStateForTemplate(found, {
      title: preservedHeadline,
      source: preservedSubtitle,
    });
    editorState.showLogo = preservedLogoShow || editorState.showLogo;
    if (preservedLogoSrc) editorState.logoSrc = preservedLogoSrc;
    editorState.extraTitles = preservedExtras;

    pushHistoryNow();
    renderTemplateRailUI();
    renderLayerBarUI();
    updateStageHeaderStatus();
    scheduleCanvasRedraw();
  };

  const addNewExtraTitle = () => {
    const count = (editorState.extraTitles || []).length;
    const created = createExtraTitleLayer({
      text: `عنوان إضافي ${count + 1}`,
      yPercent: clamp(28 + count * 11, 14, 78),
    });
    editorState.extraTitles = [...(editorState.extraTitles || []), created];
    selectedExtraId = created.id;
    activeLayer = `extra:${created.id}`;
    activeTab = 'layers';
    pushHistoryNow();
    container.querySelectorAll('[data-ds-tab]').forEach((el) => {
      el.classList.toggle('is-active', el.getAttribute('data-ds-tab') === 'layers');
    });
    renderLayerBarUI();
    renderActivePanelUI();
    scheduleCanvasRedraw();
    showToast('تمت إضافة عنوان جديد — اسحبه بإصبعك لأي مكان في الصورة.', {
      type: 'info',
      duration: 2800,
    });
  };

  const openDrawer = async (name) => {
    activeDrawer = activeDrawer === name || name === 'close' ? '' : name;
    renderDrawerOverlayUI();

    if (activeDrawer === 'news' && !recentPostsCache && !isLoadingRecentPosts) {
      isLoadingRecentPosts = true;
      renderDrawerOverlayUI();
      try {
        recentPostsCache = await listStudioPosts({ maxItems: 25 });
      } catch {
        recentPostsCache = [];
      } finally {
        isLoadingRecentPosts = false;
        if (!disposed && activeDrawer === 'news') renderDrawerOverlayUI();
      }
    }
  };

  const onInput = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    if (target.id === 'ds-tpl-search' && target instanceof HTMLInputElement) {
      templateQuery = target.value;
      renderTemplateRailUI();
      return;
    }

    if (target.id === 'ds-json-input' && target instanceof HTMLTextAreaElement) {
      jsonImportDraft = target.value;
      return;
    }

    if (target.id === 'ds-headline' && target instanceof HTMLTextAreaElement) {
      editorState.headlineText = target.value;
      scheduleHistoryPush();
      scheduleCanvasRedraw();
      return;
    }

    if (target.id === 'ds-subtitle' && target instanceof HTMLInputElement) {
      editorState.subtitleText = target.value;
      scheduleHistoryPush();
      scheduleCanvasRedraw();
      return;
    }

    if (target.id === 'ds-badge-text' && target instanceof HTMLInputElement) {
      editorState.badgeText = target.value;
      scheduleHistoryPush();
      scheduleCanvasRedraw();
      return;
    }

    if (target.id === 'ds-brand-text' && target instanceof HTMLInputElement) {
      editorState.brandBarText = target.value;
      scheduleHistoryPush();
      scheduleCanvasRedraw();
      return;
    }

    const extraTextId = target.getAttribute('data-ds-extra-text');
    if (extraTextId && target instanceof HTMLTextAreaElement) {
      const item = (editorState.extraTitles || []).find((t) => t.id === extraTextId);
      if (item) {
        item.text = target.value;
        scheduleHistoryPush();
        scheduleCanvasRedraw();
      }
      return;
    }

    const colorInputKey = target.getAttribute('data-ds-color-input');
    if (colorInputKey && target instanceof HTMLInputElement) {
      editorState[colorInputKey] = target.value;
      scheduleHistoryPush();
      scheduleCanvasRedraw();
      return;
    }

    const rangeKey = target.getAttribute('data-ds-range');
    if (rangeKey && target instanceof HTMLInputElement) {
      const val = Number(target.value);

      if (rangeKey.startsWith('extra-')) {
        const [prefix, id] = rangeKey.split(':');
        const item = (editorState.extraTitles || []).find((t) => t.id === id);
        if (item) {
          if (prefix === 'extra-size') {
            item.fontSize = val;
            syncVisibleRangeValue(rangeKey, val, 'px');
          } else if (prefix === 'extra-x') {
            item.xPercent = val;
            syncVisibleRangeValue(rangeKey, val, '%');
          } else if (prefix === 'extra-y') {
            item.yPercent = val;
            syncVisibleRangeValue(rangeKey, val, '%');
          } else if (prefix === 'extra-rot') {
            item.rotation = val;
            syncVisibleRangeValue(rangeKey, val, '°');
          }
          scheduleHistoryPush();
          scheduleCanvasRedraw();
        }
        return;
      }

      editorState[rangeKey] = val;
      if (
        [
          'photoBrightness',
          'photoContrast',
          'photoSaturation',
          'photoGrayscale',
          'photoSepia',
          'photoBlur',
          'photoVignette',
        ].includes(rangeKey)
      ) {
        editorState.photoFilterPreset = 'custom';
      }

      const suffix =
        rangeKey === 'fontSize' || rangeKey === 'logoSize' || rangeKey === 'photoBlur'
          ? 'px'
          : rangeKey === 'photoRotation' || rangeKey === 'bgAngle'
          ? '°'
          : rangeKey === 'headlineLineHeight' ||
            rangeKey === 'headlineStroke' ||
            rangeKey === 'photoOffsetX' ||
            rangeKey === 'photoOffsetY'
          ? ''
          : '%';

      syncVisibleRangeValue(rangeKey, val, suffix);
      scheduleHistoryPush();
      scheduleCanvasRedraw();
    }
  };

  const onChange = (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    if (target.id === 'ds-font' && target instanceof HTMLSelectElement) {
      editorState.fontFamily = target.value;
      pushHistoryNow();
      scheduleCanvasRedraw();
      return;
    }

    const extraFontId = target.getAttribute('data-ds-extra-font');
    if (extraFontId && target instanceof HTMLSelectElement) {
      const item = (editorState.extraTitles || []).find((t) => t.id === extraFontId);
      if (item) {
        item.fontFamily = target.value;
        pushHistoryNow();
        scheduleCanvasRedraw();
      }
      return;
    }

    if (target.id === 'ds-photo-file' && target instanceof HTMLInputElement) {
      const file = target.files?.[0];
      target.value = '';
      if (file) {
        if (photoObjectUrl) URL.revokeObjectURL(photoObjectUrl);
        photoObjectUrl = URL.createObjectURL(file);
        photoSrc = photoObjectUrl;
        if (editorState.photoFrame === 'none') editorState.photoFrame = 'full';
        activeLayer = 'photo';
        pushHistoryNow();
        renderLayerBarUI();
        renderActivePanelUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    if (target.id === 'ds-logo-file' && target instanceof HTMLInputElement) {
      const file = target.files?.[0];
      target.value = '';
      if (file) {
        if (customLogoObjectUrl) URL.revokeObjectURL(customLogoObjectUrl);
        customLogoObjectUrl = URL.createObjectURL(file);
        editorState.logoSrc = customLogoObjectUrl;
        editorState.showLogo = true;
        activeLayer = 'logo';
        pushHistoryNow();
        renderLayerBarUI();
        renderActivePanelUI();
        scheduleCanvasRedraw();
        showToast('تم تحميل الشعار — اسحبه بإصبعك لتحديد موضعه.', { type: 'success' });
      }
    }
  };

  const onClick = async (event) => {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl) return;

    // 1) أزرار الشريط العلوي
    const topBtn = targetEl.closest('[data-ds-top]');
    if (topBtn instanceof HTMLButtonElement) {
      const op = topBtn.getAttribute('data-ds-top');
      if (op === 'exit') await goBack('dashboard');
      else if (op === 'undo') handleUndo();
      else if (op === 'redo') handleRedo();
      return;
    }

    // 2) خيارات شريط المعاينة (لمس ذكي / خطوط إرشاد / تثبيت المنصة)
    const stageOptBtn = targetEl.closest('[data-ds-stage-opt]');
    if (stageOptBtn instanceof HTMLButtonElement) {
      const opt = stageOptBtn.getAttribute('data-ds-stage-opt');
      if (opt === 'smart-touch') {
        smartTouchSelect = !smartTouchSelect;
        stageOptBtn.classList.toggle('is-active', smartTouchSelect);
        showToast(
          smartTouchSelect
            ? 'اللمس الذكي مفعّل: المس أي عنصر داخل الصورة لتحريكه مباشرة.'
            : 'تم قفل التحريك على الطبقة المختارة من الشريط فقط.',
          { type: 'info', duration: 2600 }
        );
      } else if (opt === 'grid') {
        showGuideGrid = !showGuideGrid;
        stageOptBtn.classList.toggle('is-active', showGuideGrid);
        const guide = container.querySelector('[data-ds-guide-grid]');
        if (guide) guide.classList.toggle('is-visible', showGuideGrid);
      } else if (opt === 'pin-stage') {
        stagePinned = !stagePinned;
        stageOptBtn.classList.toggle('is-active', stagePinned);
        const col = container.querySelector('[data-ds-stage-col]');
        if (col) col.classList.toggle('is-pinned-stage', stagePinned);
      }
      return;
    }

    // 3) الأدراج الذكية (سحب خبر / مشاريعي / قوالب JSON)
    const drawerBtn = targetEl.closest('[data-ds-drawer]');
    if (drawerBtn instanceof HTMLButtonElement) {
      await openDrawer(drawerBtn.getAttribute('data-ds-drawer') || 'close');
      return;
    }

    // 4) التبويبات الستة
    const tabBtn = targetEl.closest('[data-ds-tab]');
    if (tabBtn instanceof HTMLButtonElement) {
      const nextTab = tabBtn.getAttribute('data-ds-tab') || 'templates';
      if (nextTab !== activeTab) {
        activeTab = nextTab;
        container.querySelectorAll('[data-ds-tab]').forEach((el) => {
          const isAct = el.getAttribute('data-ds-tab') === activeTab;
          el.classList.toggle('is-active', isAct);
          el.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });
        renderActivePanelUI();
      }
      return;
    }

    // 5) شريط الطبقات
    const layerBtn = targetEl.closest('[data-ds-select-layer]');
    if (layerBtn instanceof HTMLButtonElement) {
      const key = layerBtn.getAttribute('data-ds-select-layer') || 'headline';
      activeLayer = key;
      if (key === 'logo' && !editorState.showLogo) {
        editorState.showLogo = true;
        pushHistoryNow();
        scheduleCanvasRedraw();
      }
      if (key.startsWith('extra:')) {
        selectedExtraId = key.slice(6);
      }
      renderLayerBarUI();
      if (activeTab === 'layers' && key.startsWith('extra:')) {
        renderActivePanelUI();
      }
      return;
    }

    // 6) اختيار قالب ومقاسات التصميم
    const tplBtn = targetEl.closest('[data-ds-select-tpl]');
    if (tplBtn instanceof HTMLButtonElement) {
      applyTemplateById(tplBtn.getAttribute('data-ds-select-tpl') || '');
      return;
    }

    const sizeBtn = targetEl.closest('[data-ds-size]');
    if (sizeBtn instanceof HTMLButtonElement) {
      const [w, h] = (sizeBtn.getAttribute('data-ds-size') || '1080x1080')
        .split('x')
        .map((n) => Number(n));
      if (w >= 480 && h >= 480) {
        editorState.canvasWidth = w;
        editorState.canvasHeight = h;
        pushHistoryNow();
        updateStageHeaderStatus();
        renderActivePanelUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    // 7) خيارات النصوص والألوان والشارات والإطارات والفلاتر
    const alignBtn = targetEl.closest('[data-ds-align]');
    if (alignBtn instanceof HTMLButtonElement) {
      const al = alignBtn.getAttribute('data-ds-align') || 'right';
      editorState.textAlign = al;
      editorState.textXPercent = al === 'center' ? 50 : al === 'left' ? 8 : 92;
      pushHistoryNow();
      renderActivePanelUI();
      scheduleCanvasRedraw();
      return;
    }

    const colorBtn = targetEl.closest('[data-ds-color]');
    if (colorBtn instanceof HTMLButtonElement) {
      const raw = colorBtn.getAttribute('data-ds-color') || '';
      const sep = raw.indexOf(':');
      if (sep > 0) {
        const key = raw.slice(0, sep);
        const val = raw.slice(sep + 1);
        editorState[key] = val;
        pushHistoryNow();
        renderActivePanelUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    const toggleBtn = targetEl.closest('[data-ds-toggle]');
    if (toggleBtn instanceof HTMLButtonElement) {
      const key = toggleBtn.getAttribute('data-ds-toggle') || '';
      if (key in editorState) {
        editorState[key] = !editorState[key];
        if (key === 'showLogo' && editorState.showLogo) {
          activeLayer = 'logo';
        }
        pushHistoryNow();
        renderLayerBarUI();
        renderActivePanelUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    const quickPosBtn = targetEl.closest('[data-ds-quick-pos]');
    if (quickPosBtn instanceof HTMLButtonElement) {
      const [layer, xStr, yStr] = (quickPosBtn.getAttribute('data-ds-quick-pos') || '').split(':');
      const x = Number(xStr);
      const y = Number(yStr);
      if (layer === 'headline') {
        editorState.textXPercent = x;
        editorState.textYPercent = y;
        editorState.textAlign = x === 50 ? 'center' : x < 30 ? 'left' : 'right';
      } else if (layer === 'logo') {
        editorState.logoXPercent = x;
        editorState.logoYPercent = y;
        editorState.showLogo = true;
      }
      pushHistoryNow();
      renderActivePanelUI();
      scheduleCanvasRedraw();
      return;
    }

    const badgeStyleBtn = targetEl.closest('[data-ds-badge-style]');
    if (badgeStyleBtn instanceof HTMLButtonElement) {
      editorState.badgeStyle = badgeStyleBtn.getAttribute('data-ds-badge-style') || 'auto';
      pushHistoryNow();
      renderActivePanelUI();
      scheduleCanvasRedraw();
      return;
    }

    const frameBtn = targetEl.closest('[data-ds-frame]');
    if (frameBtn instanceof HTMLButtonElement) {
      editorState.photoFrame = frameBtn.getAttribute('data-ds-frame') || 'full';
      pushHistoryNow();
      renderActivePanelUI();
      scheduleCanvasRedraw();
      return;
    }

    const filterPresetBtn = targetEl.closest('[data-ds-filter-preset]');
    if (filterPresetBtn instanceof HTMLButtonElement) {
      const pid = filterPresetBtn.getAttribute('data-ds-filter-preset') || 'original';
      const preset = PHOTO_FILTER_PRESETS.find((p) => p.id === pid);
      if (preset) {
        editorState.photoFilterPreset = preset.id;
        Object.assign(editorState, preset.values);
        pushHistoryNow();
        renderActivePanelUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    const logoShapeBtn = targetEl.closest('[data-ds-logo-shape]');
    if (logoShapeBtn instanceof HTMLButtonElement) {
      editorState.logoShape = logoShapeBtn.getAttribute('data-ds-logo-shape') || 'rounded';
      pushHistoryNow();
      renderActivePanelUI();
      scheduleCanvasRedraw();
      return;
    }

    const brandStyleBtn = targetEl.closest('[data-ds-brand-style]');
    if (brandStyleBtn instanceof HTMLButtonElement) {
      editorState.brandBarStyle = brandStyleBtn.getAttribute('data-ds-brand-style') || 'strip';
      pushHistoryNow();
      renderActivePanelUI();
      scheduleCanvasRedraw();
      return;
    }

    const bgPresetBtn = targetEl.closest('[data-ds-bg-preset]');
    if (bgPresetBtn instanceof HTMLButtonElement) {
      const idx = Number(bgPresetBtn.getAttribute('data-ds-bg-preset'));
      const g = BG_GRADIENT_PRESETS[idx];
      if (g) {
        editorState.bgColorStart = g.start;
        editorState.bgColorEnd = g.end;
        editorState.textColor = g.text;
        pushHistoryNow();
        renderActivePanelUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    const ovStyleBtn = targetEl.closest('[data-ds-overlay-style]');
    if (ovStyleBtn instanceof HTMLButtonElement) {
      editorState.overlayStyle = ovStyleBtn.getAttribute('data-ds-overlay-style') || 'bottom-gradient';
      pushHistoryNow();
      renderActivePanelUI();
      scheduleCanvasRedraw();
      return;
    }

    // 8) إجراءات العناوين الإضافية المتعددة
    const extraDupId = targetEl.closest('[data-ds-extra-dup]')?.getAttribute('data-ds-extra-dup');
    if (extraDupId) {
      const orig = (editorState.extraTitles || []).find((t) => t.id === extraDupId);
      if (orig) {
        const copy = createExtraTitleLayer({
          ...orig,
          id: undefined,
          yPercent: clamp((orig.yPercent || 44) + 9, 8, 88),
        });
        editorState.extraTitles = [...editorState.extraTitles, copy];
        activeLayer = `extra:${copy.id}`;
        pushHistoryNow();
        renderLayerBarUI();
        renderActivePanelUI();
        scheduleCanvasRedraw();
      }
      return;
    }

    const extraDelId = targetEl.closest('[data-ds-extra-del]')?.getAttribute('data-ds-extra-del');
    if (extraDelId) {
      editorState.extraTitles = (editorState.extraTitles || []).filter((t) => t.id !== extraDelId);
      if (activeLayer === `extra:${extraDelId}`) activeLayer = 'headline';
      pushHistoryNow();
      renderLayerBarUI();
      renderActivePanelUI();
      scheduleCanvasRedraw();
      return;
    }

    const extraColorBtn = targetEl.closest('[data-ds-extra-color]');
    if (extraColorBtn instanceof HTMLButtonElement) {
      const raw = extraColorBtn.getAttribute('data-ds-extra-color') || '';
      const sep = raw.indexOf(':');
      if (sep > 0) {
        const id = raw.slice(0, sep);
        const hex = raw.slice(sep + 1);
        const item = (editorState.extraTitles || []).find((t) => t.id === id);
        if (item) {
          item.color = hex;
          pushHistoryNow();
          renderActivePanelUI();
          scheduleCanvasRedraw();
        }
      }
      return;
    }

    const extraBgBtn = targetEl.closest('[data-ds-extra-bg]');
    if (extraBgBtn instanceof HTMLButtonElement) {
      const raw = extraBgBtn.getAttribute('data-ds-extra-bg') || '';
      const sep = raw.indexOf(':');
      if (sep > 0) {
        const id = raw.slice(0, sep);
        const bg = raw.slice(sep + 1);
        const item = (editorState.extraTitles || []).find((t) => t.id === id);
        if (item) {
          item.bgColor = bg;
          pushHistoryNow();
          renderActivePanelUI();
          scheduleCanvasRedraw();
        }
      }
      return;
    }

    // 9) سحب خبر جاهز / فتح وحذف المشاريع المحلية
    const pullPostId = targetEl.closest('[data-ds-pull-post]')?.getAttribute('data-ds-pull-post');
    if (pullPostId && Array.isArray(recentPostsCache)) {
      const p = recentPostsCache.find((item) => item.id === pullPostId);
      if (p) {
        editorState.headlineText = p.title || editorState.headlineText;
        editorState.subtitleText = p.sourceLabel || p.sectionName || editorState.subtitleText;
        if (p.isBreaking) editorState.badgeText = 'عاجل';
        if (p.coverImageUrl) {
          if (photoObjectUrl) {
            URL.revokeObjectURL(photoObjectUrl);
            photoObjectUrl = '';
          }
          photoSrc = p.coverImageUrl;
          if (editorState.photoFrame === 'none') editorState.photoFrame = 'full';
        }
        activeDrawer = '';
        pushHistoryNow();
        renderDrawerOverlayUI();
        renderActivePanelUI();
        scheduleCanvasRedraw();
        showToast('تم سحب عنوان وصورة الخبر إلى لوحة المونتاج.', { type: 'success' });
      }
      return;
    }

    const loadProjId = targetEl.closest('[data-ds-load-proj]')?.getAttribute('data-ds-load-proj');
    if (loadProjId) {
      const pr = readSavedProjects().find((x) => x.id === loadProjId);
      if (pr && pr.editorState) {
        if (pr.templateId && allTemplates.some((t) => t.id === pr.templateId)) {
          selectedTemplateId = pr.templateId;
        }
        editorState = cloneEditorState(pr.editorState);
        if (pr.photoUrl) photoSrc = pr.photoUrl;
        activeDrawer = '';
        pushHistoryNow();
        renderDrawerOverlayUI();
        renderLayerBarUI();
        renderActivePanelUI();
        scheduleCanvasRedraw();
        showToast(`تم فتح المشروع «${pr.name}».`, { type: 'success' });
      }
      return;
    }

    const delProjId = targetEl.closest('[data-ds-del-proj]')?.getAttribute('data-ds-del-proj');
    if (delProjId) {
      const next = readSavedProjects().filter((x) => x.id !== delProjId);
      writeSavedProjects(next);
      renderDrawerOverlayUI();
      showToast('تم حذف المشروع المحلي.', { type: 'info' });
      return;
    }

    // 10) مركز قوالب JSON و Gemini
    const jsonOpBtn = targetEl.closest('[data-ds-json-op]');
    if (jsonOpBtn instanceof HTMLButtonElement) {
      const op = jsonOpBtn.getAttribute('data-ds-json-op');

      if (op === 'copy-prompt') {
        await copyToClipboard(
          GEMINI_TEMPLATE_SPEC_PROMPT,
          'تم نسخ أمر توليد قالب Gemini بنجاح.'
        );
        return;
      }

      if (op === 'export-current') {
        const exported = exportTemplateJsonFromState(getSelectedTemplate(), editorState);
        jsonImportDraft = JSON.stringify(exported, null, 2);
        renderDrawerOverlayUI();
        await copyToClipboard(jsonImportDraft, 'تم توليد ونسخ كود JSON لتصميمك الحالي.');
        return;
      }

      if (op === 'preview') {
        try {
          const normalized = validateAndNormalizeTemplateJson(jsonImportDraft);
          jsonPreviewTemplate = normalized;
          const prevTitle = editorState.headlineText;
          editorState = buildDefaultEditorStateForTemplate(normalized, { title: prevTitle });
          pushHistoryNow();
          renderDrawerOverlayUI();
          updateStageHeaderStatus();
          scheduleCanvasRedraw();
          showToast(`تمت معاينة القالب «${normalized.name}» مباشرة على اللوحة.`, {
            type: 'success',
          });
        } catch (err) {
          showToast(err?.message || 'كود JSON غير صالح.', { type: 'error', duration: 4800 });
        }
        return;
      }

      if (op === 'clear-preview') {
        jsonPreviewTemplate = null;
        renderDrawerOverlayUI();
        updateStageHeaderStatus();
        scheduleCanvasRedraw();
        return;
      }

      if (op === 'save-cloud') {
        setButtonBusy(jsonOpBtn, true, 'جارٍ الحفظ...');
        try {
          const saved = await saveCustomTemplate(jsonImportDraft);
          if (disposed) return;
          jsonPreviewTemplate = null;
          allTemplates = [saved, ...allTemplates.filter((t) => t.id !== saved.id)];
          templateSearchIndex.updateItems(allTemplates);
          selectedTemplateId = saved.id;
          activeDrawer = '';
          renderDrawerOverlayUI();
          if (activeTab === 'templates') renderTemplateRailUI();
          updateStageHeaderStatus();
          scheduleCanvasRedraw();
          showToast(`تم حفظ القالب «${saved.name}» في السحابة وأصبح متاحاً للفريق.`, {
            type: 'success',
            duration: 4500,
          });
        } catch (err) {
          if (!disposed) {
            showToast(err?.message || 'تعذّر حفظ القالب السحابي.', {
              type: 'error',
              duration: 5000,
            });
          }
        } finally {
          if (!disposed) setButtonBusy(jsonOpBtn, false);
        }
      }
      return;
    }

    // 11) الإجراءات العامة داخل اللوحات
    const actionBtn = targetEl.closest('[data-ds-action]');
    if (actionBtn instanceof HTMLButtonElement) {
      const action = actionBtn.getAttribute('data-ds-action');

      if (action === 'quick-add-extra' || action === 'add-extra-title') {
        addNewExtraTitle();
      } else if (action === 'clear-tpl-search') {
        templateQuery = '';
        const inp = container.querySelector('#ds-tpl-search');
        if (inp instanceof HTMLInputElement) {
          inp.value = '';
          inp.focus();
        }
        renderTemplateRailUI();
      } else if (action === 'pin-current-tpl') {
        const tplId = getSelectedTemplate().id;
        const nowPinned = toggleUserPinnedTemplate(tplId);
        allTemplates = allTemplates.map((t) =>
          t.id === tplId
            ? { ...t, userPinned: nowPinned, isPinned: Boolean(t.adminPinned || nowPinned) }
            : t
        );
        templateSearchIndex.updateItems(allTemplates);
        renderActivePanelUI();
        showToast(nowPinned ? 'تم تثبيت القالب في قائمتك.' : 'تم إلغاء التثبيت.', {
          type: 'info',
          duration: 2200,
        });
      } else if (action === 'reset-current-tpl') {
        const prevTitle = editorState.headlineText;
        editorState = buildDefaultEditorStateForTemplate(getSelectedTemplate(), {
          title: prevTitle,
        });
        activeLayer = 'headline';
        pushHistoryNow();
        renderLayerBarUI();
        renderActivePanelUI();
        scheduleCanvasRedraw();
        showToast('تمت إعادة ضبط القالب لإعداداته الأصلية.', { type: 'info' });
      } else if (action === 'delete-cloud-tpl') {
        const cur = getSelectedTemplate();
        if (cur.source !== 'custom') return;
        const ok = await confirmModal({
          title: 'حذف القالب السحابي',
          icon: 'trash-2',
          tone: 'danger',
          message: `سيتم حذف القالب «${cur.name}» من مكتبة الفريق نهائياً. هل أنت متأكد؟`,
          confirmText: 'حذف القالب',
          cancelText: 'إلغاء',
        });
        if (!ok || disposed) return;
        try {
          await deleteCustomTemplate(cur.id);
          allTemplates = allTemplates.filter((t) => t.id !== cur.id);
          templateSearchIndex.updateItems(allTemplates);
          selectedTemplateId = allTemplates[0]?.id || '';
          renderActivePanelUI();
          scheduleCanvasRedraw();
          showToast('تم حذف القالب السحابي بنجاح.', { type: 'info' });
        } catch (err) {
          showToast(err?.message || 'تعذّر حذف القالب.', { type: 'error' });
        }
      } else if (action === 'pick-photo') {
        const inp = container.querySelector('#ds-photo-file');
        if (inp instanceof HTMLInputElement) inp.click();
      } else if (action === 'clear-photo') {
        if (photoObjectUrl) {
          URL.revokeObjectURL(photoObjectUrl);
          photoObjectUrl = '';
        }
        photoSrc = '';
        pushHistoryNow();
        renderActivePanelUI();
        scheduleCanvasRedraw();
      } else if (action === 'reset-photo-adjust') {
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
        renderActivePanelUI();
        scheduleCanvasRedraw();
        showToast('تم تصفير موضع وفلاتر الصورة.', { type: 'info' });
      } else if (action === 'pick-logo') {
        const inp = container.querySelector('#ds-logo-file');
        if (inp instanceof HTMLInputElement) inp.click();
      } else if (action === 'reset-logo') {
        if (customLogoObjectUrl) {
          URL.revokeObjectURL(customLogoObjectUrl);
          customLogoObjectUrl = '';
        }
        const defaults = buildDefaultEditorStateForTemplate(getSelectedTemplate());
        editorState.logoSrc = defaults.logoSrc;
        editorState.logoSize = defaults.logoSize;
        editorState.logoOpacity = 100;
        editorState.logoXPercent = defaults.logoXPercent;
        editorState.logoYPercent = defaults.logoYPercent;
        pushHistoryNow();
        renderActivePanelUI();
        scheduleCanvasRedraw();
      } else if (action === 'save-project-now') {
        await handleSaveLocalProject();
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
    if (photoObjectUrl) URL.revokeObjectURL(photoObjectUrl);
    if (customLogoObjectUrl) URL.revokeObjectURL(customLogoObjectUrl);
    unbindCanvasGestures();
    clearAdaptiveDock(DOCK_ID);
    setFullscreenMode(false);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderDesignerView;

// === END OF js/views/designer/designer.js ===
