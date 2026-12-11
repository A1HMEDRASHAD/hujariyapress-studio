// =============================================================================
// التقويم العربي الزجاجي الذكي — استوديو حجرية برس (Hujariya Press)
// بديل احترافي موحّد لتقويم المتصفح التقليدي للجدولة وأي اختيار تاريخ/وقت بالنظام
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط — متوافق تماماً مع الهواتف
// =============================================================================

import {
  escapeHtml,
  iconHtml,
  normalizeToDate,
  renderIcons,
  showToast,
} from './ui.js';

const ARABIC_MONTHS = Object.freeze([
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
]);

// أسبوع عربي يبدأ بالسبت
const ARABIC_WEEKDAYS_SHORT = Object.freeze([
  'سبت',
  'أحد',
  'إثنين',
  'ثلاثاء',
  'أربعاء',
  'خميس',
  'جمعة',
]);

const ARABIC_WEEKDAYS_FULL = Object.freeze([
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
]);

// =============================================================================
// 1. حقن تنسيقات التقويم الذكي مرة واحدة (تستخدم متغيرات الهوية في tokens.css)
// =============================================================================

function ensureSmartCalendarStyles() {
  if (document.getElementById('hp-smart-calendar-style')) return;

  const style = document.createElement('style');
  style.id = 'hp-smart-calendar-style';
  style.textContent = `
    .hp-cal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 86;
      background: rgba(30, 22, 29, 0.38);
      backdrop-filter: blur(5px);
      -webkit-backdrop-filter: blur(5px);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 12px 12px calc(12px + var(--hp-safe-bottom, 0px));
      animation: hpFadeIn 170ms var(--hp-ease, ease);
    }

    .hp-cal-sheet {
      width: 100%;
      max-width: 440px;
      max-height: min(90dvh, 720px);
      border-radius: 28px;
      background: rgba(255, 255, 255, 0.96);
      border: 1px solid rgba(225, 29, 72, 0.2);
      box-shadow: var(--hp-shadow-lg, 0 22px 60px rgba(30, 22, 29, 0.22));
      display: flex;
      flex-direction: column;
      overflow: hidden;
      animation: hpCalRise 240ms cubic-bezier(0.34, 1.35, 0.64, 1);
    }

    @keyframes hpCalRise {
      from { opacity: 0; transform: translateY(22px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }

    .hp-cal-head {
      padding: 14px 16px 12px;
      border-bottom: 1px solid var(--hp-divider, rgba(225, 29, 72, 0.1));
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .hp-cal-title-wrap {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
    }

    .hp-cal-title-icon {
      width: 36px;
      height: 36px;
      border-radius: 12px;
      background: var(--hp-rose-100, #ffe4e6);
      color: var(--hp-crimson, #e11d48);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .hp-cal-title {
      font-family: var(--hp-font-heading);
      font-size: 0.98rem;
      font-weight: 800;
      color: var(--hp-ink, #1e161d);
    }

    .hp-cal-summary-line {
      font-size: 0.76rem;
      font-weight: 700;
      color: var(--hp-crimson, #e11d48);
      margin-top: 2px;
    }

    .hp-cal-body {
      padding: 14px 16px;
      overflow-y: auto;
      overscroll-behavior: contain;
      -webkit-overflow-scrolling: touch;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .hp-cal-presets {
      display: flex;
      gap: 7px;
      overflow-x: auto;
      padding-bottom: 2px;
      scrollbar-width: none;
    }

    .hp-cal-presets::-webkit-scrollbar {
      display: none;
    }

    .hp-cal-preset-btn {
      flex-shrink: 0;
      border: 1px solid rgba(225, 29, 72, 0.18);
      border-radius: 999px;
      background: var(--hp-rose-50, #fff1f2);
      color: var(--hp-ink-secondary, #5b4855);
      padding: 6px 12px;
      font-size: 0.76rem;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      transition: background-color 160ms ease, color 160ms ease, border-color 160ms ease, transform 140ms ease;
    }

    .hp-cal-preset-btn:hover,
    .hp-cal-preset-btn.is-active {
      background: linear-gradient(135deg, var(--hp-crimson-bright, #f43f5e), var(--hp-crimson, #e11d48));
      border-color: transparent;
      color: #ffffff;
    }

    .hp-cal-preset-btn:active {
      transform: scale(0.96);
    }

    .hp-cal-month-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-radius: 16px;
      background: var(--hp-rose-50, #fff1f2);
      border: 1px solid var(--hp-glass-border, rgba(225, 29, 72, 0.14));
    }

    .hp-cal-month-label {
      font-family: var(--hp-font-heading);
      font-size: 0.94rem;
      font-weight: 800;
      color: var(--hp-ink, #1e161d);
      text-align: center;
      flex: 1;
    }

    .hp-cal-nav-btn {
      width: 36px;
      height: 36px;
      border-radius: 12px;
      border: 1px solid rgba(225, 29, 72, 0.14);
      background: #ffffff;
      color: var(--hp-ink, #1e161d);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background-color 150ms ease, color 150ms ease, transform 130ms ease;
    }

    .hp-cal-nav-btn:hover {
      color: var(--hp-crimson, #e11d48);
      border-color: rgba(225, 29, 72, 0.3);
    }

    .hp-cal-nav-btn:active {
      transform: scale(0.93);
    }

    .hp-cal-weekdays,
    .hp-cal-days {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: 4px;
      text-align: center;
    }

    .hp-cal-weekday {
      font-size: 0.72rem;
      font-weight: 800;
      color: var(--hp-ink-muted, #87717f);
      padding: 4px 0;
    }

    .hp-cal-day {
      height: 40px;
      border-radius: 13px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--hp-ink, #1e161d);
      font-size: 0.86rem;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      position: relative;
      transition: background-color 140ms ease, color 140ms ease, transform 120ms ease, border-color 140ms ease;
    }

    .hp-cal-day:hover:not(:disabled) {
      background: var(--hp-rose-50, #fff1f2);
      border-color: rgba(225, 29, 72, 0.22);
      color: var(--hp-crimson, #e11d48);
    }

    .hp-cal-day:active:not(:disabled) {
      transform: scale(0.92);
    }

    .hp-cal-day.is-today {
      border-color: rgba(225, 29, 72, 0.42);
      color: var(--hp-crimson, #e11d48);
      background: rgba(255, 241, 242, 0.6);
    }

    .hp-cal-day.is-selected {
      background: linear-gradient(135deg, var(--hp-crimson-bright, #f43f5e), var(--hp-crimson, #e11d48));
      border-color: transparent;
      color: #ffffff;
      box-shadow: 0 6px 14px rgba(225, 29, 72, 0.3);
    }

    .hp-cal-day.is-outside {
      visibility: hidden;
      pointer-events: none;
    }

    .hp-cal-day:disabled {
      opacity: 0.3;
      cursor: not-allowed;
    }

    .hp-cal-time-box {
      border-radius: 18px;
      padding: 12px;
      background: var(--hp-rose-50, #fff1f2);
      border: 1px solid var(--hp-glass-border, rgba(225, 29, 72, 0.14));
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .hp-cal-time-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 0.8rem;
      font-weight: 800;
      color: var(--hp-ink-secondary, #5b4855);
    }

    .hp-cal-time-controls {
      display: grid;
      grid-template-columns: 1fr auto 1fr auto;
      align-items: center;
      gap: 8px;
      direction: ltr;
    }

    .hp-cal-stepper {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      background: #ffffff;
      border: 1px solid rgba(225, 29, 72, 0.16);
      border-radius: 14px;
      padding: 4px;
    }

    .hp-cal-step-btn {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      border: 0;
      background: var(--hp-rose-50, #fff1f2);
      color: var(--hp-crimson, #e11d48);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }

    .hp-cal-step-btn:active {
      transform: scale(0.92);
    }

    .hp-cal-step-val {
      font-family: var(--hp-font-heading);
      font-size: 1.08rem;
      font-weight: 800;
      color: var(--hp-ink, #1e161d);
      min-width: 32px;
      text-align: center;
    }

    .hp-cal-colon {
      font-size: 1.1rem;
      font-weight: 800;
      color: var(--hp-crimson, #e11d48);
    }

    .hp-cal-period-toggle {
      display: flex;
      flex-direction: column;
      gap: 4px;
      direction: rtl;
    }

    .hp-cal-period-btn {
      height: 20px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid rgba(225, 29, 72, 0.18);
      background: #ffffff;
      color: var(--hp-ink-secondary, #5b4855);
      font-size: 0.72rem;
      font-weight: 800;
      cursor: pointer;
    }

    .hp-cal-period-btn.is-active {
      background: var(--hp-crimson, #e11d48);
      border-color: transparent;
      color: #ffffff;
    }

    .hp-cal-quick-mins {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .hp-cal-qmin-btn {
      flex: 1;
      height: 30px;
      border-radius: 10px;
      border: 1px solid rgba(225, 29, 72, 0.14);
      background: #ffffff;
      color: var(--hp-ink-secondary, #5b4855);
      font-size: 0.76rem;
      font-weight: 700;
      cursor: pointer;
    }

    .hp-cal-qmin-btn.is-active {
      background: var(--hp-rose-100, #ffe4e6);
      border-color: var(--hp-crimson, #e11d48);
      color: var(--hp-crimson, #e11d48);
    }

    .hp-cal-foot {
      padding: 12px 16px 14px;
      border-top: 1px solid var(--hp-divider, rgba(225, 29, 72, 0.1));
      display: flex;
      align-items: center;
      gap: 8px;
    }

    @media (min-width: 720px) {
      .hp-cal-backdrop {
        align-items: center;
      }
    }
  `;

  document.head.appendChild(style);
}

// =============================================================================
// 2. أدوات تحويل الوقت وتنسيق التاريخ العربي المقروء
// =============================================================================

function toHour12Parts(hour24) {
  const safe = ((Number(hour24) || 0) % 24 + 24) % 24;
  return {
    period: safe >= 12 ? 'pm' : 'am',
    hour12: safe % 12 || 12,
  };
}

function fromHour12Parts(hour12, period) {
  const h = Math.max(1, Math.min(12, Number(hour12) || 12));
  if (period === 'am') {
    return h === 12 ? 0 : h;
  }
  return h === 12 ? 12 : h + 12;
}

function isSameCalendarDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

/**
 * تنسيق تاريخ/وقت بصيغة عربية واضحة ومقروءة للعرض في أزرار وبطاقات الاستوديو.
 */
export function formatSmartDateTimeAr(dateLike, { includeTime = true } = {}) {
  const date = normalizeToDate(dateLike);
  if (!date) return '';

  const weekday = ARABIC_WEEKDAYS_FULL[date.getDay()] || '';
  const day = date.getDate();
  const month = ARABIC_MONTHS[date.getMonth()] || '';
  const year = date.getFullYear();

  const datePart = `${weekday}، ${day} ${month} ${year}`;
  if (!includeTime) return datePart;

  const { hour12, period } = toHour12Parts(date.getHours());
  const mins = String(date.getMinutes()).padStart(2, '0');
  const periodLabel = period === 'am' ? 'صباحاً' : 'مساءً';
  return `${datePart} — ${String(hour12).padStart(2, '0')}:${mins} ${periodLabel}`;
}

function buildSmartPresets(minDate) {
  const now = new Date();
  const minMs = minDate ? minDate.getTime() : 0;

  const addMinutes = (mins) => {
    const d = new Date(now.getTime() + mins * 60 * 1000);
    d.setSeconds(0, 0);
    return d;
  };

  const tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21, 0, 0, 0);
  const tomorrowMorning = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 0, 0, 0);
  const tomorrowEvening = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 20, 0, 0, 0);

  const list = [
    { id: 'in30m', label: 'بعد 30 دقيقة', date: addMinutes(30) },
    { id: 'in1h', label: 'بعد ساعة', date: addMinutes(60) },
    { id: 'in3h', label: 'بعد 3 ساعات', date: addMinutes(180) },
    { id: 'tonight', label: 'الليلة 9:00 م', date: tonight },
    { id: 'tomAm', label: 'غداً 8:00 ص', date: tomorrowMorning },
    { id: 'tomPm', label: 'غداً 8:00 م', date: tomorrowEvening },
  ];

  return list.filter((p) => p.date.getTime() >= minMs);
}

// =============================================================================
// 3. فتح التقويم العربي الذكي (يرجع Promise: Date | null عند المسح | undefined عند الإلغاء)
// =============================================================================

export function openSmartCalendar({
  title = 'جدولة موعد النشر',
  value = null,
  minDate = null,
  includeTime = true,
  allowClear = true,
  confirmText = 'اعتماد الموعد',
  clearText = 'إزالة الجدولة',
} = {}) {
  ensureSmartCalendarStyles();

  const resolvedMin = normalizeToDate(minDate);
  const resolvedInitial = normalizeToDate(value);

  // تحديد التاريخ الافتراضي عند الفتح (بعد ساعة من الآن إذا كان الحقل فارغاً)
  let selectedDate;
  if (resolvedInitial) {
    selectedDate = new Date(resolvedInitial.getTime());
  } else {
    const base = resolvedMin ? new Date(Math.max(Date.now(), resolvedMin.getTime())) : new Date();
    selectedDate = new Date(base.getTime() + 60 * 60 * 1000);
    selectedDate.setMinutes(Math.ceil(selectedDate.getMinutes() / 15) * 15, 0, 0);
  }
  selectedDate.setSeconds(0, 0);

  let viewYear = selectedDate.getFullYear();
  let viewMonth = selectedDate.getMonth();
  let activePresetId = '';

  const presets = includeTime ? buildSmartPresets(resolvedMin) : [];

  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'hp-cal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', title);

    const cleanupAndResolve = (result) => {
      document.removeEventListener('keydown', onKeydown);
      if (backdrop.parentNode) {
        backdrop.parentNode.removeChild(backdrop);
      }

      const hasModal = Boolean(document.querySelector('#modal-root .hp-modal-backdrop'));
      const hasMore = Boolean(document.querySelector('.hp-more-backdrop'));
      const diagRoot = document.getElementById('diag-root');
      const hasDiag = Boolean(diagRoot && !diagRoot.hidden);
      if (!hasModal && !hasMore && !hasDiag) {
        document.body.classList.remove('hp-scroll-locked');
      }

      resolve(result);
    };

    const onKeydown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cleanupAndResolve(undefined);
      }
    };

    const render = () => {
      const today = new Date();
      const minDayStart = resolvedMin ? startOfDay(resolvedMin) : null;
      const firstOfMonth = new Date(viewYear, viewMonth, 1);
      const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

      // تحويل بداية الأسبوع بحيث يكون السبت = 0
      const leadingEmpty = (firstOfMonth.getDay() + 1) % 7;

      const dayCells = [];
      for (let i = 0; i < leadingEmpty; i += 1) {
        dayCells.push('<span class="hp-cal-day is-outside" aria-hidden="true"></span>');
      }

      for (let dayNum = 1; dayNum <= daysInMonth; dayNum += 1) {
        const cellDate = new Date(viewYear, viewMonth, dayNum);
        const isToday = isSameCalendarDay(cellDate, today);
        const isSelected = isSameCalendarDay(cellDate, selectedDate);
        const isDisabled = Boolean(minDayStart && cellDate.getTime() < minDayStart.getTime());

        dayCells.push(`
          <button
            type="button"
            class="hp-cal-day ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}"
            data-cal-day="${dayNum}"
            ${isDisabled ? 'disabled' : ''}
            aria-pressed="${isSelected ? 'true' : 'false'}"
          >
            ${dayNum}
          </button>
        `);
      }

      const { hour12, period } = toHour12Parts(selectedDate.getHours());
      const mins = selectedDate.getMinutes();

      backdrop.innerHTML = `
        <div class="hp-cal-sheet">
          <div class="hp-cal-head">
            <div class="hp-cal-title-wrap">
              <span class="hp-cal-title-icon">${iconHtml('calendar-clock', 'hp-icon')}</span>
              <div style="min-width:0;">
                <div class="hp-cal-title">${escapeHtml(title)}</div>
                <div class="hp-cal-summary-line">${escapeHtml(
                  formatSmartDateTimeAr(selectedDate, { includeTime })
                )}</div>
              </div>
            </div>
            <button
              type="button"
              class="hp-btn hp-btn-ghost hp-btn-icon hp-btn-sm"
              data-cal-action="cancel"
              aria-label="إغلاق التقويم"
            >
              ${iconHtml('x', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div class="hp-cal-body">
            ${
              presets.length > 0
                ? `
                  <div class="hp-cal-presets" aria-label="اختصارات زمنية سريعة">
                    ${presets
                      .map(
                        (p) => `
                          <button
                            type="button"
                            class="hp-cal-preset-btn ${activePresetId === p.id ? 'is-active' : ''}"
                            data-cal-preset="${escapeHtml(p.id)}"
                          >
                            ${iconHtml('sparkles', 'hp-icon hp-icon-sm')}
                            <span>${escapeHtml(p.label)}</span>
                          </button>
                        `
                      )
                      .join('')}
                  </div>
                `
                : ''
            }

            <div class="hp-cal-month-bar">
              <button type="button" class="hp-cal-nav-btn" data-cal-action="prev-month" aria-label="الشهر السابق">
                ${iconHtml('chevron-right', 'hp-icon hp-icon-sm')}
              </button>
              <div class="hp-cal-month-label">${escapeHtml(ARABIC_MONTHS[viewMonth])} ${viewYear}</div>
              <button type="button" class="hp-cal-nav-btn" data-cal-action="next-month" aria-label="الشهر التالي">
                ${iconHtml('chevron-left', 'hp-icon hp-icon-sm')}
              </button>
            </div>

            <div>
              <div class="hp-cal-weekdays">
                ${ARABIC_WEEKDAYS_SHORT.map(
                  (wd) => `<span class="hp-cal-weekday">${escapeHtml(wd)}</span>`
                ).join('')}
              </div>
              <div class="hp-cal-days">${dayCells.join('')}</div>
            </div>

            ${
              includeTime
                ? `
                  <div class="hp-cal-time-box">
                    <div class="hp-cal-time-head">
                      <span style="display:inline-flex;align-items:center;gap:6px;">
                        ${iconHtml('clock', 'hp-icon hp-icon-sm')}
                        <span>تحديد الساعة والدقائق</span>
                      </span>
                      <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-cal-action="jump-today" style="min-height:28px;padding:0 8px;font-size:0.74rem;">
                        اليوم
                      </button>
                    </div>

                    <div class="hp-cal-time-controls">
                      <div class="hp-cal-stepper" aria-label="تعديل الساعة">
                        <button type="button" class="hp-cal-step-btn" data-cal-time="hour-down" aria-label="إنقاص ساعة">
                          ${iconHtml('minus', 'hp-icon hp-icon-sm')}
                        </button>
                        <span class="hp-cal-step-val">${String(hour12).padStart(2, '0')}</span>
                        <button type="button" class="hp-cal-step-btn" data-cal-time="hour-up" aria-label="زيادة ساعة">
                          ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                        </button>
                      </div>

                      <span class="hp-cal-colon">:</span>

                      <div class="hp-cal-stepper" aria-label="تعديل الدقائق">
                        <button type="button" class="hp-cal-step-btn" data-cal-time="min-down" aria-label="إنقاص 5 دقائق">
                          ${iconHtml('minus', 'hp-icon hp-icon-sm')}
                        </button>
                        <span class="hp-cal-step-val">${String(mins).padStart(2, '0')}</span>
                        <button type="button" class="hp-cal-step-btn" data-cal-time="min-up" aria-label="زيادة 5 دقائق">
                          ${iconHtml('plus', 'hp-icon hp-icon-sm')}
                        </button>
                      </div>

                      <div class="hp-cal-period-toggle" aria-label="صباحاً أو مساءً">
                        <button type="button" class="hp-cal-period-btn ${period === 'am' ? 'is-active' : ''}" data-cal-period="am">ص</button>
                        <button type="button" class="hp-cal-period-btn ${period === 'pm' ? 'is-active' : ''}" data-cal-period="pm">م</button>
                      </div>
                    </div>

                    <div class="hp-cal-quick-mins" aria-label="دقائق سريعة">
                      ${[0, 15, 30, 45]
                        .map(
                          (q) => `
                            <button type="button" class="hp-cal-qmin-btn ${mins === q ? 'is-active' : ''}" data-cal-qmin="${q}">
                              :${String(q).padStart(2, '0')}
                            </button>
                          `
                        )
                        .join('')}
                    </div>
                  </div>
                `
                : ''
            }
          </div>

          <div class="hp-cal-foot">
            <button type="button" class="hp-btn hp-btn-primary" style="flex:1;" data-cal-action="confirm">
              ${iconHtml('check', 'hp-icon hp-icon-sm')}
              <span>${escapeHtml(confirmText)}</span>
            </button>
            ${
              allowClear && resolvedInitial
                ? `
                  <button type="button" class="hp-btn hp-btn-soft" data-cal-action="clear">
                    ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                    <span>${escapeHtml(clearText)}</span>
                  </button>
                `
                : ''
            }
          </div>
        </div>
      `;

      renderIcons(backdrop);
    };

    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) {
        cleanupAndResolve(undefined);
        return;
      }

      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      // 1) اختيار اختصار زمني سريع
      const presetBtn = target.closest('[data-cal-preset]');
      if (presetBtn instanceof HTMLButtonElement) {
        const id = presetBtn.getAttribute('data-cal-preset');
        const found = presets.find((p) => p.id === id);
        if (found) {
          activePresetId = found.id;
          selectedDate = new Date(found.date.getTime());
          viewYear = selectedDate.getFullYear();
          viewMonth = selectedDate.getMonth();
          render();
        }
        return;
      }

      // 2) اختيار يوم من الشبكة
      const dayBtn = target.closest('[data-cal-day]');
      if (dayBtn instanceof HTMLButtonElement && !dayBtn.disabled) {
        const dayNum = Number.parseInt(dayBtn.getAttribute('data-cal-day') || '0', 10);
        if (dayNum >= 1 && dayNum <= 31) {
          activePresetId = '';
          selectedDate = new Date(
            viewYear,
            viewMonth,
            dayNum,
            selectedDate.getHours(),
            selectedDate.getMinutes(),
            0,
            0
          );
          render();
        }
        return;
      }

      // 3) تعديل الساعات والدقائق
      const timeBtn = target.closest('[data-cal-time]');
      if (timeBtn instanceof HTMLButtonElement) {
        activePresetId = '';
        const op = timeBtn.getAttribute('data-cal-time');
        const { hour12, period } = toHour12Parts(selectedDate.getHours());
        let nextHour12 = hour12;
        let nextMins = selectedDate.getMinutes();

        if (op === 'hour-up') nextHour12 = hour12 >= 12 ? 1 : hour12 + 1;
        else if (op === 'hour-down') nextHour12 = hour12 <= 1 ? 12 : hour12 - 1;
        else if (op === 'min-up') nextMins = (Math.floor(nextMins / 5) * 5 + 5) % 60;
        else if (op === 'min-down') nextMins = (Math.ceil(nextMins / 5) * 5 + 55) % 60;

        selectedDate.setHours(fromHour12Parts(nextHour12, period), nextMins, 0, 0);
        render();
        return;
      }

      // 4) صباحاً / مساءً
      const periodBtn = target.closest('[data-cal-period]');
      if (periodBtn instanceof HTMLButtonElement) {
        activePresetId = '';
        const nextPeriod = periodBtn.getAttribute('data-cal-period');
        const { hour12 } = toHour12Parts(selectedDate.getHours());
        selectedDate.setHours(fromHour12Parts(hour12, nextPeriod));
        render();
        return;
      }

      // 5) دقائق سريعة
      const qminBtn = target.closest('[data-cal-qmin]');
      if (qminBtn instanceof HTMLButtonElement) {
        activePresetId = '';
        const q = Number.parseInt(qminBtn.getAttribute('data-cal-qmin') || '0', 10);
        selectedDate.setMinutes(q, 0, 0);
        render();
        return;
      }

      // 6) التنقل بين الأشهر والتأكيد والإلغاء
      const actionBtn = target.closest('[data-cal-action]');
      if (actionBtn instanceof HTMLButtonElement) {
        const action = actionBtn.getAttribute('data-cal-action');

        if (action === 'cancel') {
          cleanupAndResolve(undefined);
        } else if (action === 'clear') {
          cleanupAndResolve(null);
        } else if (action === 'prev-month') {
          viewMonth -= 1;
          if (viewMonth < 0) {
            viewMonth = 11;
            viewYear -= 1;
          }
          render();
        } else if (action === 'next-month') {
          viewMonth += 1;
          if (viewMonth > 11) {
            viewMonth = 0;
            viewYear += 1;
          }
          render();
        } else if (action === 'jump-today') {
          const now = new Date();
          viewYear = now.getFullYear();
          viewMonth = now.getMonth();
          selectedDate.setFullYear(now.getFullYear(), now.getMonth(), now.getDate());
          render();
        } else if (action === 'confirm') {
          if (resolvedMin && selectedDate.getTime() < resolvedMin.getTime()) {
            showToast('اختر وقتاً في المستقبل (بعد الوقت الحالي) لاعتماد الجدولة.', {
              type: 'warning',
              duration: 4000,
            });
            return;
          }
          cleanupAndResolve(new Date(selectedDate.getTime()));
        }
      }
    });

    render();
    document.body.appendChild(backdrop);
    document.body.classList.add('hp-scroll-locked');
    document.addEventListener('keydown', onKeydown);
  });
}

export default openSmartCalendar;

// === END OF js/core/smart-calendar.js ===
