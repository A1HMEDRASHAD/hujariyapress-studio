// =============================================================================
// شاشة «حسابي والأمان» — استوديو حجرية برس (Hujariya Press)
// قفل الاستوديو الحقيقي ببصمة الهاتف والسمات الحيوية (WebAuthn Platform Auth)
// رمز قفل PIN مشفّر (SHA-256 + Salt) + لوحة أرقام تفاعلية + تحكم في مهلة القفل
// تعديل الملف والصورة عبر R2 + أجهزتي المتصلة + تسجيل الخروج الآمن
// تصميم One UI رأسي رحب بدون قص نصوص — صفر إيموجي — أيقونات Lucide فقط
// =============================================================================

import { logoutStudio } from '../../core/auth.js';
import { openDiagnostics } from '../../core/diagnostics.js';
import { navigateTo } from '../../core/router.js';
import { getState, isDeveloper } from '../../core/state.js';
import {
  confirmModal,
  escapeAttr,
  escapeHtml,
  formatRelativeTimeAr,
  iconHtml,
  promptModal,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../../core/ui.js';
import {
  getRoleDisplayMeta,
  subscribeStaffSessions,
} from '../../services/staff-service.js';
import {
  removeMySecurityPin,
  revokeMyOwnSession,
  setMyPasskeyPreference,
  setMySecurityPin,
  updateMyPersonalProfile,
  uploadSystemImageFile,
} from '../../services/system-service.js';

export const BIO_CRED_PREFIX = 'hp_bio_cred_v1_';
export const BIO_AUTOLOCK_PREFIX = 'hp_bio_autolock_v1_';
export const LOCK_TIMEOUT_PREFIX = 'hp_lock_timeout_v1_';

const LOCK_TIMEOUT_OPTIONS = Object.freeze([
  { ms: 0, label: 'فوري' },
  { ms: 30000, label: '30 ثانية' },
  { ms: 60000, label: 'دقيقة واحدة' },
]);

// =============================================================================
// 1. أدوات التشفير وإعدادات القفل ومحرك البصمة الحقيقية للهاتف (WebAuthn)
// =============================================================================

function ensureSystemStylesheet() {
  if (document.getElementById('hp-system-css')) return;
  const link = document.createElement('link');
  link.id = 'hp-system-css';
  link.rel = 'stylesheet';
  link.href = './css/system.css';
  document.head.appendChild(link);
}

function getArabicInitials(name = '') {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ح';
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0] || ''}${parts[1][0] || ''}`;
}

function bufferToBase64Url(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8Array(base64Url) {
  const pad = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function checkPlatformBiometricsSupport() {
  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    !window.PublicKeyCredential ||
    typeof navigator.credentials?.create !== 'function'
  ) {
    return { supported: false, reason: 'يتطلب متصفحاً حديثاً عبر اتصال آمن (HTTPS).' };
  }

  try {
    const avail = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    if (!avail) {
      return {
        supported: false,
        reason: 'لم يتم العثور على قفل بصمة أو وجه مفعّل في إعدادات هذا الهاتف.',
      };
    }
    return { supported: true, reason: '' };
  } catch {
    return { supported: false, reason: 'تعذّر التحقق من مستشعر السمات الحيوية على هذا الجهاز.' };
  }
}

export function getStoredBioCredId(uid) {
  try {
    return window.localStorage.getItem(`${BIO_CRED_PREFIX}${uid}`) || '';
  } catch {
    return '';
  }
}

function setStoredBioCredId(uid, credId) {
  try {
    if (credId) window.localStorage.setItem(`${BIO_CRED_PREFIX}${uid}`, credId);
    else window.localStorage.removeItem(`${BIO_CRED_PREFIX}${uid}`);
  } catch {
    // تجاهل
  }
}

export function isStudioAutoLockEnabled(uid) {
  try {
    return window.localStorage.getItem(`${BIO_AUTOLOCK_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

function setStudioAutoLockEnabled(uid, enabled) {
  try {
    window.localStorage.setItem(`${BIO_AUTOLOCK_PREFIX}${uid}`, enabled ? '1' : '0');
  } catch {
    // تجاهل
  }
}

export function getStudioLockTimeoutMs(uid) {
  try {
    const raw = window.localStorage.getItem(`${LOCK_TIMEOUT_PREFIX}${uid}`);
    const parsed = Number(raw);
    if (raw !== null && Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  } catch {
    // تجاهل
  }
  return 0; // افتراضياً: قفل فوري عند العودة للاستوديو
}

function setStudioLockTimeoutMs(uid, ms) {
  try {
    window.localStorage.setItem(`${LOCK_TIMEOUT_PREFIX}${uid}`, String(Math.max(0, Number(ms) || 0)));
  } catch {
    // تجاهل
  }
}

/**
 * تسجيل البصمة الحقيقية للهاتف عبر WebAuthn Platform Authenticator.
 */
async function registerPhoneBiometrics({ uid, email, displayName }) {
  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);
  const userIdBytes = new TextEncoder().encode(String(uid || 'staff').slice(0, 48));

  const credential = await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: {
        name: 'استوديو حجرية برس',
        id: window.location.hostname,
      },
      user: {
        id: userIdBytes,
        name: email || uid,
        displayName: displayName || 'عضو كادر',
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },
        { alg: -257, type: 'public-key' },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60000,
      attestation: 'none',
    },
  });

  if (!credential?.rawId) {
    throw new Error('لم يكتمل تسجيل البصمة على الجهاز.');
  }

  const credId = bufferToBase64Url(credential.rawId);
  setStoredBioCredId(uid, credId);
  return {
    credId,
    meta: {
      device: navigator.platform || 'هاتف ذكي',
      enabledAt: Date.now(),
    },
  };
}

/**
 * التحقق الحقيقي ببصمة الهاتف أو الوجه عبر WebAuthn (دون تقييد transports لتفادي تعارض أندرويد).
 */
export async function verifyPhoneBiometrics(uid) {
  const credId = getStoredBioCredId(uid);
  if (!credId) {
    throw new Error('البصمة غير مسجّلة على هذا الجهاز بعد؛ فعّلها أولاً.');
  }

  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      rpId: window.location.hostname,
      allowCredentials: [
        {
          id: base64UrlToUint8Array(credId),
          type: 'public-key',
        },
      ],
      userVerification: 'required',
      timeout: 60000,
    },
  });

  if (!assertion) {
    throw new Error('لم يكتمل التحقق ببصمة الهاتف.');
  }
  return true;
}

/**
 * شاشة القفل الأمنية الزجاجية الكاملة (البصمة الحقيقية + لوحة أرقام PIN التفاعلية).
 */
export function openStudioLockScreen({
  uid,
  displayName,
  hasBioOnDevice,
  pinHash,
  pinSalt,
  onUnlocked = null,
}) {
  if (document.getElementById('hp-studio-lock-overlay')) return;
  ensureSystemStylesheet();

  const hasPin = Boolean(pinHash && pinSalt);
  if (!hasBioOnDevice && !hasPin) return;

  let enteredPin = '';
  let showPinPad = !hasBioOnDevice;
  let bioBusy = false;

  document.body.dataset.studioLocked = 'on';

  const overlay = document.createElement('div');
  overlay.id = 'hp-studio-lock-overlay';
  overlay.className = 'hp-lock-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');

  const cleanupLock = () => {
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
    delete document.body.dataset.studioLocked;
  };

  const unlockSuccess = () => {
    cleanupLock();
    if (typeof onUnlocked === 'function') onUnlocked();
  };

  const setErr = (msg = '') => {
    const el = overlay.querySelector('[data-lock-err]');
    if (el) el.textContent = msg;
  };

  const updateDotsUi = (shake = false) => {
    const dotsWrap = overlay.querySelector('[data-lock-dots]');
    if (!dotsWrap) return;
    const dots = dotsWrap.querySelectorAll('.hp-lock-pin-dot');
    dots.forEach((dot, idx) => {
      dot.classList.toggle('is-filled', idx < enteredPin.length);
    });
    if (shake) {
      dotsWrap.classList.remove('is-shake');
      void dotsWrap.offsetWidth;
      dotsWrap.classList.add('is-shake');
    }
  };

  const verifyEnteredPin = async (explicitSubmit = false) => {
    if (!hasPin) return;
    if (enteredPin.length < 4) {
      if (explicitSubmit) {
        setErr('أدخل 4 أرقام على الأقل.');
        updateDotsUi(true);
      }
      return;
    }

    const computed = await sha256Hex(`${pinSalt}:${enteredPin}:${uid}`);
    if (computed === pinHash) {
      unlockSuccess();
      return;
    }

    if (explicitSubmit || enteredPin.length >= 6) {
      setErr('رمز PIN غير صحيح؛ حاول مجدداً.');
      enteredPin = '';
      updateDotsUi(true);
    }
  };

  const triggerBioVerify = async () => {
    if (bioBusy || !hasBioOnDevice) return;
    bioBusy = true;
    setErr('');
    const bioBtn = overlay.querySelector('[data-lock-op="bio"]');
    if (bioBtn instanceof HTMLButtonElement) bioBtn.disabled = true;

    try {
      await verifyPhoneBiometrics(uid);
      unlockSuccess();
    } catch (err) {
      const msg =
        err?.name === 'NotAllowedError'
          ? 'تم إلغاء التحقق؛ اضغط الزر مجدداً لوضع بصمتك أو استخدم رمز PIN.'
          : err?.name === 'InvalidStateError'
          ? 'لم يُعثر على مفتاح البصمة على هذا المتصفح؛ استخدم رمز PIN أو أعد تسجيل البصمة.'
          : err?.message || 'تعذّر التحقق ببصمة الهاتف.';
      setErr(msg);
      if (hasPin) {
        showPinPad = true;
        renderCard();
        setErr(msg);
      }
    } finally {
      bioBusy = false;
      const latestBtn = overlay.querySelector('[data-lock-op="bio"]');
      if (latestBtn instanceof HTMLButtonElement) latestBtn.disabled = false;
    }
  };

  const renderCard = () => {
    overlay.innerHTML = `
      <div class="hp-lock-card">
        <span class="hp-lock-ring">
          ${iconHtml(hasBioOnDevice && !showPinPad ? 'fingerprint' : 'lock', 'hp-icon hp-icon-lg')}
        </span>

        <div>
          <h2 class="hp-lock-title">استوديو حجرية برس مقفل</h2>
          <p class="hp-lock-sub">
            أهلاً ${escapeHtml(displayName || 'بك')} — تحقّق من هويتك للمتابعة
          </p>
        </div>

        ${
          hasBioOnDevice
            ? `
              <button type="button" class="hp-lock-bio-btn" data-lock-op="bio">
                ${iconHtml('fingerprint', 'hp-icon')}
                <span>فتح ببصمة الهاتف / الوجه</span>
              </button>
            `
            : ''
        }

        ${
          hasPin && showPinPad
            ? `
              <div class="hp-lock-pin-section">
                <div class="hp-lock-pin-dots" data-lock-dots aria-label="رمز PIN">
                  <span class="hp-lock-pin-dot"></span>
                  <span class="hp-lock-pin-dot"></span>
                  <span class="hp-lock-pin-dot"></span>
                  <span class="hp-lock-pin-dot"></span>
                  <span class="hp-lock-pin-dot"></span>
                  <span class="hp-lock-pin-dot"></span>
                </div>

                <div class="hp-lock-keypad">
                  ${['1', '2', '3', '4', '5', '6', '7', '8', '9']
                    .map(
                      (d) =>
                        `<button type="button" class="hp-lock-key" data-lock-digit="${d}">${d}</button>`
                    )
                    .join('')}
                  <button type="button" class="hp-lock-key is-fn" data-lock-op="backspace" aria-label="مسح">
                    ${iconHtml('delete', 'hp-icon hp-icon-sm')}
                  </button>
                  <button type="button" class="hp-lock-key" data-lock-digit="0">0</button>
                  <button type="button" class="hp-lock-key is-ok" data-lock-op="submit-pin">
                    فتح
                  </button>
                </div>
              </div>
            `
            : ''
        }

        <div class="hp-lock-err" data-lock-err role="alert"></div>

        <div class="hp-lock-foot-actions">
          ${
            hasBioOnDevice && hasPin
              ? `
                <button type="button" class="hp-lock-link-btn is-accent" data-lock-op="toggle-pin">
                  ${iconHtml(showPinPad ? 'fingerprint' : 'key-round', 'hp-icon hp-icon-sm')}
                  <span>${showPinPad ? 'إخفاء لوحة PIN' : 'الفتح برمز PIN'}</span>
                </button>
              `
              : ''
          }
          <button type="button" class="hp-lock-link-btn" data-lock-op="logout">
            ${iconHtml('log-out', 'hp-icon hp-icon-sm')}
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>
    `;
    renderIcons(overlay);
    updateDotsUi(false);
  };

  const onKeyDown = async (ev) => {
    if (!hasPin || !showPinPad) return;
    if (/^\d$/.test(ev.key) && enteredPin.length < 6) {
      enteredPin += ev.key;
      setErr('');
      updateDotsUi(false);
      await verifyEnteredPin(false);
    } else if (ev.key === 'Backspace') {
      enteredPin = enteredPin.slice(0, -1);
      setErr('');
      updateDotsUi(false);
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      await verifyEnteredPin(true);
    }
  };

  overlay.addEventListener('click', async (ev) => {
    const el = ev.target instanceof Element ? ev.target : null;
    if (!el) return;

    const digitBtn = el.closest('[data-lock-digit]');
    if (digitBtn instanceof HTMLButtonElement) {
      const digit = digitBtn.getAttribute('data-lock-digit') || '';
      if (digit && enteredPin.length < 6) {
        enteredPin += digit;
        setErr('');
        updateDotsUi(false);
        await verifyEnteredPin(false);
      }
      return;
    }

    const opBtn = el.closest('[data-lock-op]');
    if (!(opBtn instanceof HTMLButtonElement)) return;
    const op = opBtn.getAttribute('data-lock-op');

    if (op === 'bio') {
      await triggerBioVerify();
    } else if (op === 'backspace') {
      enteredPin = enteredPin.slice(0, -1);
      setErr('');
      updateDotsUi(false);
    } else if (op === 'submit-pin') {
      await verifyEnteredPin(true);
    } else if (op === 'toggle-pin') {
      showPinPad = !showPinPad;
      enteredPin = '';
      renderCard();
    } else if (op === 'logout') {
      cleanupLock();
      await logoutStudio();
    }
  });

  document.addEventListener('keydown', onKeyDown);
  document.body.appendChild(overlay);
  renderCard();
}

// =============================================================================
// 2. نقطة الدخول الرئيسية لشاشة «حسابي والأمان»
// =============================================================================

export async function renderProfileView(container) {
  if (!container) return () => {};
  ensureSystemStylesheet();

  let disposed = false;
  let busyKey = '';
  let bioSupport = { supported: false, reason: 'جارٍ فحص مستشعر البصمة...' };
  let isCheckingBio = true;
  let mySessions = [];
  let isLoadingSessions = true;

  const initState = getState();
  const initStaff = initState.auth?.staff || {};
  const initUser = initState.auth?.user || {};
  const myUid = initUser.uid || initStaff.uid || '';
  const myEmail = String(initUser.email || initStaff.email || '').trim().toLowerCase();

  let profileDraft = {
    displayName: String(initStaff.displayName || initUser.displayName || '').trim(),
    jobTitle: String(initStaff.jobTitle || '').trim(),
    whatsapp: String(initStaff.whatsapp || '').trim(),
    bio: String(initStaff.bio || '').trim(),
    photoUrl: String(initStaff.photoUrl || initUser.photoURL || '').trim(),
  };

  // ===========================================================================
  // 3. رسم أقسام الشاشة (تحديث جزئي ناعم دون لمس حقول النموذج)
  // ===========================================================================

  const renderHeroOnly = () => {
    const host = container.querySelector('[data-prf-hero-host]');
    if (!host) return;

    const st = getState();
    const staff = st.auth?.staff || {};
    const roleMeta = getRoleDisplayMeta(staff.role || 'correspondent');
    const name = profileDraft.displayName || staff.displayName || 'عضو الكادر';

    host.innerHTML = `
      <section class="sys-hero">
        <div class="sys-profile-card">
          <div class="sys-avatar-xl-wrap">
            <span class="sys-avatar-xl">
              ${
                profileDraft.photoUrl
                  ? `<img src="${escapeAttr(profileDraft.photoUrl)}" alt="">`
                  : escapeHtml(getArabicInitials(name))
              }
            </span>
            <button
              type="button"
              class="sys-avatar-cam"
              data-prf-op="pick-avatar"
              title="تغيير الصورة الشخصية"
              aria-label="تغيير الصورة الشخصية"
              ${busyKey === 'avatar' ? 'disabled' : ''}
            >
              ${iconHtml('camera', 'hp-icon hp-icon-sm')}
            </button>
          </div>

          <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:5px;">
            <h1 class="sys-hero-title" style="font-size:1.18rem;">${escapeHtml(name)}</h1>
            <div style="font-family:var(--hp-font-mono);font-size:0.76rem;color:var(--hp-ink-muted);direction:ltr;text-align:right;">
              ${escapeHtml(myEmail)}
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:2px;">
              <span class="sys-badge">
                ${iconHtml(roleMeta.icon, 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(roleMeta.label)}</span>
              </span>
              ${
                staff.publicWriterEnabled
                  ? `<span class="sys-badge is-success">${iconHtml(
                      'feather',
                      'hp-icon hp-icon-sm'
                    )}<span>أقلام حجرية برس</span></span>`
                  : ''
              }
            </div>
          </div>
        </div>
      </section>
    `;
    renderIcons(host);
  };

  const renderSecurityPanelOnly = () => {
    const host = container.querySelector('[data-prf-security-host]');
    if (!host) return;

    const st = getState();
    const staff = st.auth?.staff || {};
    const hasPin = Boolean(staff.pinHash && staff.pinSalt);
    const hasBioCred = Boolean(getStoredBioCredId(myUid));
    const bioActive = Boolean(staff.passkeyEnabled && hasBioCred);
    const hasAnyLock = bioActive || hasPin;
    const autoLockOn = isStudioAutoLockEnabled(myUid);
    const currentTimeoutMs = getStudioLockTimeoutMs(myUid);
    const busy = busyKey === 'bio' || busyKey === 'pin';

    const bioStatusBadge = isCheckingBio
      ? '<span class="sys-badge is-neutral">جارٍ الفحص...</span>'
      : bioActive
      ? '<span class="sys-badge is-success">مفعّلة</span>'
      : bioSupport.supported
      ? '<span class="sys-badge is-info">جاهز للتفعيل</span>'
      : '<span class="sys-badge is-warn">غير مدعوم</span>';

    const bioDescText = isCheckingBio
      ? 'جارٍ التحقق من دعم مستشعر البصمة أو الوجه على جهازك...'
      : bioActive
      ? 'مرتبطة بقفل الشاشة الحقيقي لهذا الهاتف؛ يمكنك اختبارها أو قفل الاستوديو فوراً.'
      : bioSupport.supported
      ? 'اضغط «تفعيل البصمة» ثم «متابعة» في نافذة النظام لربط مستشعر بصمة هاتفك الحقيقي بالاستوديو.'
      : bioSupport.reason;

    host.innerHTML = `
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div style="display:flex;flex-direction:column;gap:4px;">
            <h2 class="sys-panel-title">
              ${iconHtml('shield-check', 'hp-icon hp-icon-sm')}
              <span>حماية الاستوديو ببصمة الهاتف ورمز PIN</span>
            </h2>
            <p class="sys-panel-sub">
              اقفل الاستوديو ببصمة هاتفك الحقيقية أو رمز PIN مشفّر لحماية مسوداتك ومراسلاتك السرية.
            </p>
          </div>
        </div>

        <!-- بطاقة 1: البصمة الحقيقية للهاتف -->
        <div class="sys-sec-card ${bioActive ? 'is-active' : ''}">
          <div class="sys-sec-card-head">
            <div class="sys-sec-card-lead">
              <span class="sys-sec-card-icon">${iconHtml('fingerprint', 'hp-icon')}</span>
              <div class="sys-sec-card-title">بصمة الهاتف الحقيقية / الوجه</div>
            </div>
            ${bioStatusBadge}
          </div>

          <p class="sys-sec-card-desc">${escapeHtml(bioDescText)}</p>

          <div class="sys-sec-card-actions">
            ${
              bioActive
                ? `
                  <button type="button" class="sys-btn is-sm is-soft" data-prf-op="test-bio" ${
                    busy ? 'disabled' : ''
                  }>
                    ${iconHtml('fingerprint', 'hp-icon hp-icon-sm')}
                    <span>اختبار البصمة</span>
                  </button>
                  <button type="button" class="sys-btn is-sm is-danger" data-prf-op="disable-bio" ${
                    busy ? 'disabled' : ''
                  }>
                    ${iconHtml('x', 'hp-icon hp-icon-sm')}
                    <span>إلغاء البصمة</span>
                  </button>
                `
                : `
                  <button type="button" class="sys-btn is-primary" data-prf-op="enable-bio" ${
                    busy || !bioSupport.supported ? 'disabled' : ''
                  }>
                    ${iconHtml('fingerprint', 'hp-icon hp-icon-sm')}
                    <span>${busyKey === 'bio' ? 'جارٍ ربط البصمة...' : 'تفعيل البصمة الحقيقية'}</span>
                  </button>
                `
            }
          </div>
        </div>

        <!-- بطاقة 2: رمز القفل الاحتياطي PIN -->
        <div class="sys-sec-card ${hasPin ? 'is-active' : ''}">
          <div class="sys-sec-card-head">
            <div class="sys-sec-card-lead">
              <span class="sys-sec-card-icon">${iconHtml('key-round', 'hp-icon')}</span>
              <div class="sys-sec-card-title">رمز القفل الاحتياطي (PIN)</div>
            </div>
            ${
              hasPin
                ? '<span class="sys-badge is-success">مفعّل</span>'
                : '<span class="sys-badge is-neutral">غير مفعّل</span>'
            }
          </div>

          <p class="sys-sec-card-desc">
            ${
              hasPin
                ? 'محفوظ ومشفّر بـ SHA-256؛ يُستخدم لفتح الاستوديو مباشرة أو كبديل احتياطي للبصمة.'
                : 'رمز رقمي سريع من 4 إلى 6 أرقام يفتح به الاستوديو عبر لوحة أرقام مدمجة.'
            }
          </p>

          <div class="sys-sec-card-actions">
            <button type="button" class="sys-btn is-sm is-soft" data-prf-op="set-pin" ${
              busy ? 'disabled' : ''
            }>
              ${iconHtml('key-round', 'hp-icon hp-icon-sm')}
              <span>${hasPin ? 'تغيير رمز PIN' : 'تعيين رمز PIN'}</span>
            </button>
            ${
              hasPin
                ? `
                  <button type="button" class="sys-btn is-sm is-danger" data-prf-op="remove-pin" ${
                    busy ? 'disabled' : ''
                  }>
                    ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
                    <span>إزالة الرمز</span>
                  </button>
                `
                : ''
            }
          </div>
        </div>

        <!-- إعدادات القفل التلقائي وزر القفل الفوري -->
        ${
          hasAnyLock
            ? `
              <div
                class="sys-switch-row ${autoLockOn ? 'is-on' : ''}"
                data-prf-op="toggle-autolock"
                role="switch"
                aria-checked="${autoLockOn ? 'true' : 'false'}"
                tabindex="0"
              >
                <div class="sys-switch-info">
                  <span class="sys-switch-icon">${iconHtml('lock', 'hp-icon hp-icon-sm')}</span>
                  <div>
                    <div class="sys-switch-title">قفل الاستوديو تلقائياً</div>
                    <div class="sys-switch-desc">يطلب بصمة هاتفك أو رمز PIN تلقائياً عند فتح الاستوديو أو العودة إليه.</div>
                  </div>
                </div>
                <span class="sys-switch ${autoLockOn ? 'is-on' : ''}" aria-hidden="true">
                  <span class="sys-switch-knob"></span>
                </span>
              </div>

              ${
                autoLockOn
                  ? `
                    <div class="sys-sec-timeout-box">
                      <span class="sys-label">توقيت القفل عند الخروج والعودة للاستوديو</span>
                      <div class="sys-sec-timeout-pills">
                        ${LOCK_TIMEOUT_OPTIONS.map(
                          (opt) => `
                            <button
                              type="button"
                              class="sys-sec-timeout-btn ${
                                currentTimeoutMs === opt.ms ? 'is-active' : ''
                              }"
                              data-prf-timeout="${opt.ms}"
                            >
                              ${escapeHtml(opt.label)}
                            </button>
                          `
                        ).join('')}
                      </div>
                    </div>
                  `
                  : ''
              }

              <button type="button" class="sys-btn is-primary" style="width:100%;height:46px;" data-prf-op="lock-now">
                ${iconHtml('lock', 'hp-icon hp-icon-sm')}
                <span>قفل الاستوديو وتجربة البصمة الآن</span>
              </button>
            `
            : ''
        }
      </section>
    `;
    renderIcons(host);
  };

  const renderSessionsPanelOnly = () => {
    const host = container.querySelector('[data-prf-sessions-host]');
    if (!host) return;

    host.innerHTML = `
      <section class="sys-panel">
        <div class="sys-panel-head">
          <h2 class="sys-panel-title">
            ${iconHtml('smartphone', 'hp-icon hp-icon-sm')}
            <span>أجهزتي وجلساتي المتصلة (${mySessions.length})</span>
          </h2>
        </div>

        ${
          isLoadingSessions
            ? '<div class="sys-skeleton" style="height:68px;"></div>'
            : mySessions.length === 0
            ? '<p class="sys-panel-sub">لا توجد جلسات أجهزة أخرى مسجّلة حالياً على حسابك.</p>'
            : `
              <div class="sys-list">
                ${mySessions
                  .map(
                    (s) => `
                      <div class="sys-item-row">
                        <div class="sys-item-main">
                          <span class="sys-switch-icon">${iconHtml('smartphone', 'hp-icon hp-icon-sm')}</span>
                          <div style="min-width:0;">
                            <div class="sys-item-title">${escapeHtml(s.deviceName)}</div>
                            <div class="sys-item-meta">
                              آخر نشاط: ${escapeHtml(formatRelativeTimeAr(s.lastSeenAt) || 'الآن')}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          class="sys-btn is-sm is-danger"
                          data-prf-revoke="${escapeAttr(s.id)}"
                        >
                          إنهاء
                        </button>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            `
        }
      </section>
    `;
    renderIcons(host);
  };

  // ===========================================================================
  // 4. بناء الهيكل العام للشاشة
  // ===========================================================================

  container.innerHTML = `
    <div class="sys-page">
      <div data-prf-hero-host></div>

      <section class="sys-panel">
        <div class="sys-panel-head">
          <h2 class="sys-panel-title">
            ${iconHtml('user-cog', 'hp-icon hp-icon-sm')}
            <span>بياناتي المهنية والتعريفية</span>
          </h2>
          <button type="button" class="sys-btn is-primary is-sm" data-prf-op="save-profile">
            ${iconHtml('check', 'hp-icon hp-icon-sm')}
            <span>حفظ التعديلات</span>
          </button>
        </div>

        <div class="sys-two-cols">
          <div class="sys-field">
            <label class="sys-label" for="prf-name">الاسم الكامل *</label>
            <input id="prf-name" type="text" class="sys-input" maxlength="80" value="${escapeAttr(
              profileDraft.displayName
            )}">
          </div>
          <div class="sys-field">
            <label class="sys-label" for="prf-job">المسمى الوظيفي</label>
            <input id="prf-job" type="text" class="sys-input" maxlength="80" value="${escapeAttr(
              profileDraft.jobTitle
            )}" placeholder="مثال: محرر ميداني — الحجرية">
          </div>
        </div>

        <div class="sys-field">
          <label class="sys-label" for="prf-wa">رقم الواتساب للتواصل الداخلي</label>
          <input id="prf-wa" type="tel" class="sys-input is-ltr" maxlength="30" value="${escapeAttr(
            profileDraft.whatsapp
          )}" placeholder="+9677...">
        </div>

        <div class="sys-field">
          <label class="sys-label" for="prf-bio">نبذة مهنية موجزة</label>
          <textarea id="prf-bio" class="sys-textarea" rows="3" placeholder="نبذة تعريفية عنك وعن مجالك الصحفي...">${escapeHtml(
            profileDraft.bio
          )}</textarea>
        </div>
      </section>

      <div data-prf-security-host></div>
      <div data-prf-sessions-host></div>

      <section class="sys-panel">
        <div class="sys-panel-head">
          <h2 class="sys-panel-title">
            ${iconHtml('compass', 'hp-icon hp-icon-sm')}
            <span>أدواتي السريعة والمساندة</span>
          </h2>
        </div>

        <div class="sys-quick-grid">
          <button type="button" class="sys-quick-tile" data-prf-goto="notes">
            <span class="sys-quick-tile-icon">${iconHtml('sticky-note', 'hp-icon')}</span>
            <span>ملاحظاتي الشخصية</span>
          </button>
          <button type="button" class="sys-quick-tile" data-prf-goto="support">
            <span class="sys-quick-tile-icon">${iconHtml('life-buoy', 'hp-icon')}</span>
            <span>الدعم الفني</span>
          </button>
          <button type="button" class="sys-quick-tile" data-prf-goto="alerts">
            <span class="sys-quick-tile-icon">${iconHtml('bell', 'hp-icon')}</span>
            <span>الإشعارات والتعاميم</span>
          </button>
          ${
            isDeveloper(initState)
              ? `
                <button type="button" class="sys-quick-tile" data-prf-goto="developer">
                  <span class="sys-quick-tile-icon">${iconHtml('terminal', 'hp-icon')}</span>
                  <span>مركز المطور</span>
                </button>
              `
              : ''
          }
          <button type="button" class="sys-quick-tile" data-prf-op="diagnostics">
            <span class="sys-quick-tile-icon">${iconHtml('stethoscope', 'hp-icon')}</span>
            <span>الفاحص الجراحي</span>
          </button>
        </div>
      </section>

      <section class="sys-panel is-danger-zone">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title" style="color:#dc2626;">
              ${iconHtml('log-out', 'hp-icon hp-icon-sm')}
              <span>تسجيل الخروج من الاستوديو</span>
            </h2>
            <p class="sys-panel-sub">
              ينهي جلستك الحالية على هذا الجهاز بأمان دون حذف مسوداتك المحفوظة سحابياً.
            </p>
          </div>
          <button type="button" class="sys-btn is-danger-solid" data-prf-op="logout">
            ${iconHtml('log-out', 'hp-icon hp-icon-sm')}
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </section>

      <input type="file" id="prf-avatar-file" accept="image/*" hidden>
    </div>
  `;

  renderIcons(container);
  renderHeroOnly();
  renderSecurityPanelOnly();
  renderSessionsPanelOnly();

  // فحص دعم البصمة الحقيقية والاشتراك في جلسات أجهزتي
  checkPlatformBiometricsSupport().then((res) => {
    if (disposed) return;
    isCheckingBio = false;
    bioSupport = res;
    renderSecurityPanelOnly();
  });

  const unsubSessions = subscribeStaffSessions(myUid, {
    onData: (list) => {
      if (disposed) return;
      isLoadingSessions = false;
      mySessions = list;
      renderSessionsPanelOnly();
    },
    onError: () => {
      if (disposed) return;
      isLoadingSessions = false;
      renderSessionsPanelOnly();
    },
  });

  // ===========================================================================
  // 5. معالجة الأحداث (حفظ الملف، رفع الصورة، البصمة الحقيقية، PIN، والخروج)
  // ===========================================================================

  const onInput = (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.id === 'prf-name' && t instanceof HTMLInputElement) profileDraft.displayName = t.value;
    else if (t.id === 'prf-job' && t instanceof HTMLInputElement) profileDraft.jobTitle = t.value;
    else if (t.id === 'prf-wa' && t instanceof HTMLInputElement) profileDraft.whatsapp = t.value;
    else if (t.id === 'prf-bio' && t instanceof HTMLTextAreaElement) profileDraft.bio = t.value;
  };

  const onChange = async (event) => {
    const t = event.target;
    if (!(t instanceof HTMLInputElement) || t.id !== 'prf-avatar-file') return;
    const file = t.files?.[0];
    t.value = '';
    if (!file) return;

    busyKey = 'avatar';
    renderHeroOnly();
    try {
      const up = await uploadSystemImageFile(file, {
        folder: 'staff/avatars',
        preserveAlpha: false,
        maxSide: 512,
      });
      if (!disposed && up?.url) {
        profileDraft.photoUrl = up.url;
        await updateMyPersonalProfile({ photoUrl: up.url });
        showToast('تم تحديث صورتك الشخصية بنجاح.', { type: 'success' });
      }
    } catch (err) {
      if (!disposed) {
        showToast(err?.message || 'تعذّر رفع الصورة الشخصية.', { type: 'error' });
      }
    } finally {
      busyKey = '';
      if (!disposed) renderHeroOnly();
    }
  };

  const onClick = async (event) => {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;

    const gotoEl = el.closest('[data-prf-goto]');
    if (gotoEl instanceof HTMLElement) {
      const route = gotoEl.getAttribute('data-prf-goto');
      if (route) await navigateTo(route);
      return;
    }

    const timeoutBtn = el.closest('[data-prf-timeout]');
    if (timeoutBtn instanceof HTMLButtonElement) {
      const ms = Number(timeoutBtn.getAttribute('data-prf-timeout')) || 0;
      setStudioLockTimeoutMs(myUid, ms);
      renderSecurityPanelOnly();
      const label = LOCK_TIMEOUT_OPTIONS.find((o) => o.ms === ms)?.label || '';
      showToast(`تم ضبط توقيت القفل التلقائي: ${label}.`, { type: 'info' });
      return;
    }

    const revokeBtn = el.closest('[data-prf-revoke]');
    if (revokeBtn instanceof HTMLButtonElement) {
      const sid = revokeBtn.getAttribute('data-prf-revoke') || '';
      const ok = await confirmModal({
        title: 'إنهاء جلسة جهاز',
        icon: 'log-out',
        tone: 'warning',
        message: 'سيتم تسجيل خروج هذا الجهاز من حسابك. هل تؤكد؟',
        confirmText: 'إنهاء الجلسة',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;
      try {
        await revokeMyOwnSession(sid);
        showToast('تم إنهاء الجلسة بنجاح.', { type: 'info' });
      } catch (err) {
        showToast(err?.message || 'تعذّر إنهاء الجلسة.', { type: 'error' });
      }
      return;
    }

    const opBtn = el.closest('[data-prf-op]');
    if (!(opBtn instanceof HTMLElement)) return;
    const op = opBtn.getAttribute('data-prf-op');

    if (op === 'pick-avatar') {
      container.querySelector('#prf-avatar-file')?.click();
    } else if (op === 'diagnostics') {
      openDiagnostics();
    } else if (op === 'save-profile' && opBtn instanceof HTMLButtonElement) {
      if (busyKey) return;
      busyKey = 'profile';
      setButtonBusy(opBtn, true, 'جارٍ الحفظ...');
      try {
        await updateMyPersonalProfile(profileDraft);
        if (!disposed) {
          renderHeroOnly();
          showToast('تم حفظ بيانات ملفك الشخصي بنجاح.', { type: 'success' });
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر حفظ الملف الشخصي.', { type: 'error' });
        }
      } finally {
        busyKey = '';
        if (!disposed) setButtonBusy(opBtn, false);
      }
    } else if (op === 'enable-bio') {
      if (busyKey) return;
      busyKey = 'bio';
      renderSecurityPanelOnly();
      try {
        const res = await registerPhoneBiometrics({
          uid: myUid,
          email: myEmail,
          displayName: profileDraft.displayName,
        });
        await setMyPasskeyPreference(true, res.meta);
        setStudioAutoLockEnabled(myUid, true);
        if (!disposed) {
          showToast('تم ربط بصمة هاتفك الحقيقية وتفعيل القفل التلقائي بنجاح.', {
            type: 'success',
            duration: 4200,
          });
        }
      } catch (err) {
        if (!disposed) {
          showToast(
            err?.name === 'NotAllowedError'
              ? 'تم إلغاء عملية تسجيل البصمة من الجهاز.'
              : err?.message || 'تعذّر تفعيل البصمة الحقيقية.',
            { type: 'error', duration: 4800 }
          );
        }
      } finally {
        busyKey = '';
        if (!disposed) renderSecurityPanelOnly();
      }
    } else if (op === 'test-bio') {
      try {
        await verifyPhoneBiometrics(myUid);
        showToast('نجح التحقق ببصمة هاتفك الحقيقية.', { type: 'success' });
      } catch (err) {
        showToast(
          err?.name === 'NotAllowedError'
            ? 'تم إلغاء التحقق بالبصمة.'
            : err?.message || 'فشل التحقق بالبصمة.',
          { type: 'error' }
        );
      }
    } else if (op === 'disable-bio') {
      const ok = await confirmModal({
        title: 'إلغاء قفل البصمة على هذا الجهاز',
        icon: 'fingerprint',
        tone: 'warning',
        message: 'هل تريد إيقاف قفل البصمة الحقيقية للهاتف لهذا الحساب؟',
        confirmText: 'إيقاف البصمة',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;
      busyKey = 'bio';
      renderSecurityPanelOnly();
      try {
        setStoredBioCredId(myUid, '');
        const staff = getState().auth?.staff || {};
        if (!staff.pinHash) {
          setStudioAutoLockEnabled(myUid, false);
        }
        await setMyPasskeyPreference(false, null);
        showToast('تم إيقاف قفل البصمة الحقيقية.', { type: 'info' });
      } catch (err) {
        showToast(err?.message || 'تعذّر إيقاف البصمة.', { type: 'error' });
      } finally {
        busyKey = '';
        if (!disposed) renderSecurityPanelOnly();
      }
    } else if (op === 'toggle-autolock') {
      const next = !isStudioAutoLockEnabled(myUid);
      setStudioAutoLockEnabled(myUid, next);
      renderSecurityPanelOnly();
      showToast(
        next ? 'تم تفعيل القفل التلقائي للاستوديو.' : 'تم إيقاف القفل التلقائي.',
        { type: 'info' }
      );
    } else if (op === 'lock-now') {
      const staff = getState().auth?.staff || {};
      openStudioLockScreen({
        uid: myUid,
        displayName: profileDraft.displayName || staff.displayName,
        hasBioOnDevice: Boolean(staff.passkeyEnabled && getStoredBioCredId(myUid)),
        pinHash: staff.pinHash || '',
        pinSalt: staff.pinSalt || '',
        onUnlocked: () => {
          showToast('تم فتح قفل الاستوديو بنجاح.', { type: 'success', duration: 2200 });
        },
      });
    } else if (op === 'set-pin') {
      const pin1 = await promptModal({
        title: 'تعيين رمز القفل الاحتياطي (PIN)',
        icon: 'key-round',
        label: 'أدخل رمزاً رقمياً من 4 إلى 6 أرقام',
        placeholder: 'مثال: 2468',
        required: true,
        confirmText: 'حفظ الرمز مشفّراً',
        cancelText: 'إلغاء',
      });
      if (!pin1 || disposed) return;
      busyKey = 'pin';
      renderSecurityPanelOnly();
      try {
        await setMySecurityPin(pin1);
        if (!isStudioAutoLockEnabled(myUid)) {
          setStudioAutoLockEnabled(myUid, true);
        }
        showToast('تم تشفير وحفظ رمز PIN وتفعيل القفل بنجاح.', { type: 'success' });
      } catch (err) {
        showToast(err?.message || 'تعذّر حفظ رمز PIN.', { type: 'error' });
      } finally {
        busyKey = '';
        if (!disposed) renderSecurityPanelOnly();
      }
    } else if (op === 'remove-pin') {
      const ok = await confirmModal({
        title: 'إزالة رمز القفل (PIN)',
        icon: 'trash-2',
        tone: 'danger',
        message: 'هل تؤكد إزالة رمز القفل الاحتياطي عن حسابك؟',
        confirmText: 'إزالة الرمز',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;
      busyKey = 'pin';
      renderSecurityPanelOnly();
      try {
        await removeMySecurityPin();
        const staff = getState().auth?.staff || {};
        if (!(staff.passkeyEnabled && getStoredBioCredId(myUid))) {
          setStudioAutoLockEnabled(myUid, false);
        }
        showToast('تمت إزالة رمز PIN.', { type: 'info' });
      } catch (err) {
        showToast(err?.message || 'تعذّر إزالة الرمز.', { type: 'error' });
      } finally {
        busyKey = '';
        if (!disposed) renderSecurityPanelOnly();
      }
    } else if (op === 'logout') {
      const confirmed = await confirmModal({
        title: 'تسجيل الخروج من الاستوديو',
        icon: 'log-out',
        tone: 'danger',
        message: 'هل تؤكد رغبتك في تسجيل الخروج من هذا الجهاز؟',
        confirmText: 'تسجيل الخروج',
        cancelText: 'إلغاء',
      });
      if (confirmed && !disposed) {
        await logoutStudio();
      }
    }
  };

  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);

  return () => {
    disposed = true;
    if (typeof unsubSessions === 'function') unsubSessions();
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

export default renderProfileView;

// === END OF js/views/profile/profile.js ===
