/* ─────────────────────────────────────────────────────────────────────────────
 * settings.js
 * Settings state + Settings tab wiring.
 *
 * Owns:
 *   • `settings` — the in-memory site settings object.
 *   • toggleSetting(key)       – flip a boolean setting
 *   • loadSettingsForm()       – sync the Settings tab inputs with state
 *   • saveSettings()           – persist Site Name / Tagline edits
 *   • applySiteIdentity()      – update header text immediately on save
 *
 * Persistence goes through Storage (storage.js) — this module never touches
 * localStorage directly.
 * ──────────────────────────────────────────────────────────────────────────── */

let settings = {};

function initSettings() {
  settings = Storage.loadSettings();
}

// ─── SETTINGS TAB FORM ───────────────────────────────────────────────────────
function loadSettingsForm() {
  const siteName = document.getElementById('s-sitename');
  const tagline  = document.getElementById('s-tagline');
  if (siteName) siteName.value = settings.siteName || 'PixelMotion';
  if (tagline)  tagline.value  = settings.tagline  || 'Free Stock Videos for Everyone';

  ['autoplay', 'loop', 'mute'].forEach(k => {
    const el = document.getElementById('tog-' + k);
    if (el) el.classList.toggle('on', !!settings[k]);
  });
}

function toggleSetting(key) {
  settings[key] = !settings[key];
  const el = document.getElementById('tog-' + key);
  if (el) el.classList.toggle('on', settings[key]);
  Storage.saveSettings(settings);
}

function saveSettings() {
  settings.siteName = document.getElementById('s-sitename').value.trim() || 'PixelMotion';
  settings.tagline  = document.getElementById('s-tagline').value.trim()  || 'Free Stock Videos for Everyone';
  Storage.saveSettings(settings);
  applySiteIdentity();
  showToast('✅ Settings saved!');
}

/**
 * Reflect settings.siteName in the header logo.
 *
 * We update only the .logo-text span, NOT the whole .logo element — otherwise
 * the <picture>/<img> tag is wiped and the logo image disappears on every
 * page load.
 *
 * For the default two-word "Pixel Motion", split into .pixel + .motion spans
 * so each can carry its own colour (see css/style.css). For any other site
 * name, render plain text — admins using Settings don't need fancy styling.
 */
function applySiteIdentity() {
  const textEl = document.querySelector('.logo .logo-text');
  if (!textEl) return;
  const name = settings.siteName || 'PixelMotion';

  if (name === 'PixelMotion') {
    textEl.innerHTML =
      '<span class="pixel">Pixel</span><span class="motion">Motion</span>';
  } else {
    textEl.textContent = name;
  }
}

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.Settings = {
  init: initSettings,
  loadForm: loadSettingsForm,
  toggle: toggleSetting,
  save: saveSettings,
  applySiteIdentity,
  get state() { return settings; }
};