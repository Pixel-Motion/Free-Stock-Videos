/* ─────────────────────────────────────────────────────────────────────────────
 * storage.js
 * LocalStorage wrapper for the PixelMotion app.
 *
 * Keys:
 *   sv_data_version  – monotonically bumped when bundled data should reset
 *   sv_user_videos   – ONLY user-added videos (defaults live in data/videos.json)
 *   sv_settings      – site settings + hover preview toggles
 *   sv_favs          – array of video ids the user has favourited
 *
 * Responsibilities:
 *   • Read / write the three persisted buckets.
 *   • Provide a single saveAll() that mirrors the legacy single-call save().
 *   • Manage data-version migration so stale local data is wiped cleanly.
 *
 * This module intentionally has NO UI code and NO knowledge of DOM elements.
 * ──────────────────────────────────────────────────────────────────────────── */

const STORAGE_KEYS = {
  version: 'sv_data_version',
  userVideos: 'sv_user_videos',
  settings: 'sv_settings',
  favs: 'sv_favs',
  customCategories: 'sv_custom_categories'
};

// ─── DATA VERSION ────────────────────────────────────────────────────────────
// Bump this whenever the bundled data/videos.json is replaced with a new set.
// The migration below will wipe any stale persisted data so the new defaults
// take effect immediately.
const DATA_VERSION = 'v2026-freshstart';

/**
 * Run once on startup. If the stored version doesn't match, clear old keys
 * (user videos, settings, favourites, version) so the app boots fresh.
 * Settings will then fall back to defaults, favourites to an empty array,
 * and user videos to an empty array — data/videos.json supplies the catalog.
 *
 * Also unconditionally wipes the legacy `sv_videos` key if present — the
 * old app stored EVERY video (including defaults) there. If your browser
 * still has that key, the new code wouldn't read it, but it would also be
 * confusing during debugging. Safe to remove since we never use it now.
 */
function migrateIfNeeded() {
  // Always purge the legacy full-list key — it's no longer the source of truth.
  localStorage.removeItem('sv_videos');

  const storedVersion = localStorage.getItem(STORAGE_KEYS.version);
  if (storedVersion !== DATA_VERSION) {
    localStorage.removeItem(STORAGE_KEYS.userVideos);
    localStorage.removeItem(STORAGE_KEYS.settings);
    localStorage.removeItem(STORAGE_KEYS.favs);
    localStorage.setItem(STORAGE_KEYS.version, DATA_VERSION);
  }
}

// ─── LOADERS ─────────────────────────────────────────────────────────────────
function loadUserVideos() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.userVideos);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function loadSettings() {
  const defaults = {
    autoplay: true,
    loop: true,
    mute: true,
    siteName: 'PixelMotion',
    tagline: 'Free Stock Videos for Everyone'
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.settings);
    if (!raw) return { ...defaults };
    // Merge so newly added keys still get their defaults.
    return { ...defaults, ...JSON.parse(raw) };
  } catch (e) {
    return { ...defaults };
  }
}

function loadFavs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.favs);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function loadCustomCategories() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.customCategories);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

// ─── SAVERS ─────────────────────────────────────────────────────────────────
function saveUserVideos(videos) {
  localStorage.setItem(STORAGE_KEYS.userVideos, JSON.stringify(videos));
}

function saveSettings(settings) {
  localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
}

function saveFavs(favs) {
  localStorage.setItem(STORAGE_KEYS.favs, JSON.stringify(favs));
}

function saveCustomCategories(cats) {
  localStorage.setItem(STORAGE_KEYS.customCategories, JSON.stringify(cats));
}

/**
 * Persist every bucket at once. Matches the legacy `save()` behavior so the
 * caller only needs a single entry point.
 */
function saveAll({ userVideos, settings, favs }) {
  if (userVideos !== undefined) saveUserVideos(userVideos);
  if (settings !== undefined)   saveSettings(settings);
  if (favs !== undefined)       saveFavs(favs);
}

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.Storage = {
  migrateIfNeeded,
  loadUserVideos,
  loadSettings,
  loadFavs,
  loadCustomCategories,
  saveUserVideos,
  saveSettings,
  saveFavs,
  saveCustomCategories,
  saveAll
};