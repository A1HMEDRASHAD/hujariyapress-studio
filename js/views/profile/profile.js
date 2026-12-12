// =============================================================================
// شاشة «حسابي والأمان» — استوديو حجرية برس (Hujariya Press)
// قفل الاستوديو الحقيقي ببصمة الهاتف والسمات الحيوية (WebAuthn Platform Auth)
// رمز قفل PIN مشفّر (SHA-256 + Salt) + تعديل الملف والصورة عبر R2 + أجهزتي المتصلة
// وصول سريع للملاحظات والدعم والإشعارات + تسجيل الخروج الآمن
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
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

const BIO_CRED_PREFIX = 'hp_bio_cred_v1_';
const BIO_AUTOLOCK_PREFIX = 'hp_bio_autolock_v1_';

// =============================================================================
// 1. أدوات التشفير ومحرّك البصمة الحقيقية للهاتف (WebAuthn Platform Authenticator)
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
        reason: 'لم يتم العثور على مستشعر بصمة أو وجه مفعّل في إعدادات هذا الجهاز.',
      };
    }
    return { supported: true, reason: '' };
  } catch {
    return { supported: false, reason: 'تعذّر التحقق من مستشعر السمات الحيوية على هذا الجهاز.' };
  }
}

function getStoredBioCredId(uid) {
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

function isBioAutoLockEnabled(uid) {
  try {
    return window.localStorage.getItem(`${BIO_AUTOLOCK_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

function setBioAutoLockEnabled(uid, enabled) {
  try {
    window.localStorage.setItem(`${BIO_AUTOLOCK_PREFIX}${uid}`, enabled ? '1' : '0');
  } catch {
    // تجاهل
  }
}

/**
 * تسجيل البصمة الحقيقية للجهاز عبر WebAuthn Platform Authenticator.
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
 * التحقق الحقيقي ببصمة الهاتف أو الوجه عبر WebAuthn.
 */
async function verifyPhoneBiometrics(uid) {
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
          transports: ['internal'],
        },
      ],
      userVerification: 'required',
      timeout: 60000,
    },
  });

  if (!assertion) {
    throw new Error('لم يكتمل التحقق بالبصمة.');
  }
  return true;
}

/**
 * شاشة القفل الفورية بملء الشاشة (تفتح بالبصمة الحقيقية للهاتف أو رمز PIN المشفّر).
 */
function openStudioLockScreen({ uid, displayName, hasBioOnDevice, pinHash, pinSalt }) {
  if (document.getElementById('hp-studio-lock-overlay')) return;

  const overlay = document.createElement('div');
  overlay.id = 'hp-studio-lock-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:9999',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:20px',
    'background:linear-gradient(165deg,rgba(255,248,249,0.97) 0%,rgba(255,228,233,0.96) 100%)',
    'backdrop-filter:blur(26px)',
    '-webkit-backdrop-filter:blur(26px)',
  ].join(';');

  const hasPin = Boolean(pinHash && pinSalt);

  overlay.innerHTML = `
    <div style="width:min(100%,390px);border-radius:32px;padding:26px 20px;background:rgba(255,255,255,0.95);border:1px solid rgba(225,29,72,0.2);box-shadow:0 24px 60px -12px rgba(30,14,22,0.22);display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center;">
      <span style="width:64px;height:64px;border-radius:22px;background:linear-gradient(145deg,#fb4b6a,#e11d48);color:#fff;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 12px 26px -6px rgba(225,29,72,0.45);">
        ${iconHtml(hasBioOnDevice ? 'fingerprint' : 'lock', 'hp-icon hp-icon-lg')}
      </span>

      <div>
        <h2 style="font-family:var(--hp-font-heading);font-size:1.15rem;font-weight:800;color:#1e161d;">
          الاستوديو مقفل أمنياً
        </h2>
        <p style="font-size:0.82rem;color:#87717f;margin-top:4px;">
          أهلاً ${escapeHtml(displayName || 'بك')} — تحقّق من هويتك للمتابعة
        </p>
      </div>

      ${
        hasBioOnDevice
          ? `
            <button type="button" class="sys-btn is-primary" style="width:100%;height:46px;" data-lock-op="bio">
              ${iconHtml('fingerprint', 'hp-icon')}
              <span>فتح ببصمة الهاتف / الوجه</span>
            </button>
          `
          : ''
      }

      ${
        hasPin
          ? `
            <div style="width:100%;display:flex;gap:8px;margin-top:4px;">
              <input
                type="password"
                inputmode="numeric"
                maxlength="6"
                class="sys-input is-ltr"
                style="text-align:center;letter-spacing:6px;font-weight:800;"
                placeholder="رمز PIN"
                data-lock-pin-input
              >
              <button type="button" class="sys-btn is-soft" style="height:44px;" data-lock-op="pin">
                فتح
              </button>
            </div>
          `
          : ''
      }

      <div data-lock-error style="font-size:0.78rem;font-weight:800;color:#dc2626;min-height:18px;"></div>
    </div>
  `;

  document.body.appendChild(overlay);
  renderIcons(overlay);

  const setErr = (msg) => {
    const el = overlay.querySelector('[data-lock-error]');
    if (el) el.textContent = msg || '';
  };

  const unlock = () => {
    overlay.remove();
    showToast('تم فتح قفل الاستوديو بنجاح.', { type: 'success', duration: 2200 });
  };

  const runBioCheck = async () => {
    setErr('');
    try {
      await verifyPhoneBiometrics(uid);
      unlock();
    } catch (err) {
      setErr(
        err?.name === 'NotAllowedError'
          ? 'تم إلغاء التحقق بالبصمة؛ حاول مجدداً أو استخدم رمز PIN.'
          : err?.message || 'تعذّر التحقق بالبصمة.'
      );
    }
  };

  overlay.addEventListener('click', async (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest('[data-lock-op]') : null;
    if (!(btn instanceof HTMLButtonElement)) return;
    const op = btn.getAttribute('data-lock-op');

    if (op === 'bio') {
      await runBioCheck();
    } else if (op === 'pin') {
      const inp = overlay.querySelector('[data-lock-pin-input]');
      const entered = inp instanceof HTMLInputElement ? inp.value.trim() : '';
      if (!entered) {
        setErr('أدخل رمز PIN أولاً.');
        return;
      }
      const computed = await sha256Hex(`${pinSalt}:${entered}:${uid}`);
      if (computed === pinHash) {
        unlock();
      } else {
        setErr('رمز PIN غير صحيح؛ حاول مجدداً.');
        if (inp instanceof HTMLInputElement) {
          inp.value = '';
          inp.focus();
        }
      }
    }
  });

  if (hasBioOnDevice) {
    window.setTimeout(runBioCheck, 220);
  }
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
    const autoLockOn = isBioAutoLockEnabled(myUid);
    const busy = busyKey === 'bio' || busyKey === 'pin';

    host.innerHTML = `
      <section class="sys-panel">
        <div class="sys-panel-head">
          <div>
            <h2 class="sys-panel-title">
              ${iconHtml('fingerprint', 'hp-icon hp-icon-sm')}
              <span>قفل الاستوديو ببصمة الهاتف الحقيقية ورمز PIN</span>
            </h2>
            <p class="sys-panel-sub">
              يستدعي هذا القفل مستشعر البصمة أو الوجه الحقيقي في جهازك عبر معيار WebAuthn لحماية مسوداتك ومراسلاتك السرية.
            </p>
          </div>

          ${
            bioActive || hasPin
              ? `
                <button type="button" class="sys-btn is-primary is-sm" data-prf-op="lock-now">
                  ${iconHtml('lock', 'hp-icon hp-icon-sm')}
                  <span>قفل الاستوديو الآن</span>
                </button>
              `
              : ''
          }
        </div>

        <div class="sys-item-row">
          <div class="sys-item-main">
            <span class="sys-switch-icon" style="${
              bioActive ? 'background:linear-gradient(145deg,#fb4b6a,#e11d48);color:#fff;' : ''
            }">
              ${iconHtml('fingerprint', 'hp-icon hp-icon-sm')}
            </span>
            <div style="min-width:0;">
              <div class="sys-item-title">البصمة الحقيقية للهاتف / Face ID</div>
              <div class="sys-item-meta">
                ${
                  isCheckingBio
                    ? 'جارٍ فحص مستشعر البصمة...'
                    : bioActive
                    ? '<span class="sys-badge is-success">مفعّلة ومربوطة بهذا الجهاز</span>'
                    : bioSupport.supported
                    ? '<span class="sys-badge is-info">الجهاز يدعم البصمة الحقيقية — جاهز للتفعيل</span>'
                    : `<span>${escapeHtml(bioSupport.reason)}</span>`
                }
              </div>
            </div>
          </div>

          <div class="sys-item-actions">
            ${
              bioActive
                ? `
                  <button type="button" class="sys-btn is-sm is-soft" data-prf-op="test-bio" ${
                    busy ? 'disabled' : ''
                  }>اختبار</button>
                  <button type="button" class="sys-btn is-sm is-danger" data-prf-op="disable-bio" ${
                    busy ? 'disabled' : ''
                  }>إلغاء</button>
                `
                : `
                  <button type="button" class="sys-btn is-sm is-primary" data-prf-op="enable-bio" ${
                    busy || !bioSupport.supported ? 'disabled' : ''
                  }>تفعيل البصمة</button>
                `
            }
          </div>
        </div>

        ${
          bioActive
            ? `
              <div
                class="sys-switch-row ${autoLockOn ? 'is-on' : ''}"
                data-prf-op="toggle-autolock"
                role="switch"
                aria-checked="${autoLockOn ? 'true' : 'false'}"
                tabindex="0"
              >
                <div class="sys-switch-info">
                  <span class="sys-switch-icon">${iconHtml('shield-check', 'hp-icon hp-icon-sm')}</span>
                  <div>
                    <div class="sys-switch-title">تفعيل القفل التلقائي عند فتح الاستوديو</div>
                    <div class="sys-switch-desc">يطلب بصمة هاتفك تلقائياً عند العودة للتطبيق على هذا الجهاز.</div>
                  </div>
                </div>
                <span class="sys-switch ${autoLockOn ? 'is-on' : ''}" aria-hidden="true">
                  <span class="sys-switch-knob"></span>
                </span>
              </div>
            `
            : ''
        }

        <div class="sys-item-row">
          <div class="sys-item-main">
            <span class="sys-switch-icon" style="${
              hasPin ? 'background:linear-gradient(145deg,#fb4b6a,#e11d48);color:#fff;' : ''
            }">
              ${iconHtml('key-round', 'hp-icon hp-icon-sm')}
            </span>
            <div style="min-width:0;">
              <div class="sys-item-title">رمز القفل الاحتياطي (PIN المشفّر)</div>
              <div class="sys-item-meta">
                ${
                  hasPin
                    ? '<span class="sys-badge is-success">مفعّل ومشفّر بـ SHA-256</span>'
                    : '<span>رمز رقمي من 4–6 أرقام يُستخدم كبديل احتياطي للبصمة</span>'
                }
              </div>
            </div>
          </div>

          <div class="sys-item-actions">
            <button type="button" class="sys-btn is-sm is-soft" data-prf-op="set-pin" ${
              busy ? 'disabled' : ''
            }>${hasPin ? 'تغيير' : 'تعيين PIN'}</button>
            ${
              hasPin
                ? `<button type="button" class="sys-icon-btn is-danger" data-prf-op="remove-pin" title="إزالة الرمز" ${
                    busy ? 'disabled' : ''
                  }>${iconHtml('trash-2', 'hp-icon hp-icon-sm')}</button>`
                : ''
            }
          </div>
        </div>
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
        setBioAutoLockEnabled(myUid, true);
        if (!disposed) {
          showToast('تم تفعيل قفل البصمة الحقيقية للهاتف بنجاح.', {
            type: 'success',
            duration: 3800,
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
        setBioAutoLockEnabled(myUid, false);
        await setMyPasskeyPreference(false, null);
        showToast('تم إيقاف قفل البصمة الحقيقية.', { type: 'info' });
      } catch (err) {
        showToast(err?.message || 'تعذّر إيقاف البصمة.', { type: 'error' });
      } finally {
        busyKey = '';
        if (!disposed) renderSecurityPanelOnly();
      }
    } else if (op === 'toggle-autolock') {
      const next = !isBioAutoLockEnabled(myUid);
      setBioAutoLockEnabled(myUid, next);
      renderSecurityPanelOnly();
      showToast(
        next ? 'تم تفعيل القفل التلقائي بالبصمة.' : 'تم إيقاف القفل التلقائي.',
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
        showToast('تم تشفير وحفظ رمز PIN بنجاح.', { type: 'success' });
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
