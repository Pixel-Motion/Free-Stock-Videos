/* ─────────────────────────────────────────────────────────────────────────────
 * admin.js
 * Admin Panel — Add / Edit / Delete videos, plus Statistics and tab switching.
 *
 * The in-memory list lives on window.App.videos. User-added videos are kept
 * separately on window.App.userVideos and persisted via Storage. Default
 * videos from data/videos.json are NOT duplicated in localStorage.
 *
 * On add / edit / delete we always re-render the public UI (grid, categories,
 * statistics, admin list) so the user sees changes instantly without a reload.
 *
 * Category model:
 *   • v.category    → string, the PRIMARY category (used everywhere existing
 *                     code reads it: search, filter, buildCard, stats).
 *   • v.categories  → array, the full set of categories this video belongs
 *                     to. The first element equals v.category. Legacy entries
 *                     that lack this field are treated as single-category.
 *
 * Custom categories the admin adds in the form are persisted to localStorage
 * (Storage.saveCustomCategories) and merged into the checklist alongside the
 * 11 built-in options.
 * ──────────────────────────────────────────────────────────────────────────── */

let editingId = null;

// Built-in category list — also rendered as default pills on the homepage.
const DEFAULT_CATEGORIES = [
  'Nature', 'City', 'Travel', 'People', 'Business', 'Lifestyle',
  'Tech', 'Abstract', 'Architecture', 'Wildlife', 'Sport'
];

// In-memory cache of admin-added categories (persisted via Storage).
let customCategories = [];

// Cache the current selection of each form's checklist so re-rendering (e.g.
// after adding a new category) preserves the user's current choices.
let addFormSelection   = [];
let editFormSelection  = [];

// ─── PANEL OPEN / CLOSE ──────────────────────────────────────────────────────
/**
 * The Admin Panel is gated by auth.js. The nav button was removed from the
 * public UI; the only ways to reach this function are:
 *   • Auth.unlock() → Admin.open() after a successful login.
 *   • The keyboard shortcut Ctrl+Shift+A → Auth.unlock() → opens login.
 *   • Visiting ?admin=1 → Auth.unlock() → opens login.
 *
 * As a defense-in-depth measure, we also check the auth flag here so that
 * any stale call to Admin.open() (e.g. from a bookmarklet) is refused.
 */
function openAdmin() {
  if (!window.Auth || !Auth.isAuthed()) {
    // Fall through to the login flow instead of silently opening.
    if (window.Auth) Auth.unlock();
    return;
  }
  // Load (or refresh) the cached list of admin-added categories every time
  // the panel opens, so any changes made in another tab are picked up.
  customCategories = Storage.loadCustomCategories();
  document.getElementById('adminOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  // Render the add-form checklist fresh, with no pre-selected categories.
  addFormSelection = [];
  renderCatChecklist('f', []);
  UI.renderAdminList();
  UI.updateStats();
  Settings.loadForm();
}

function closeAdmin() {
  document.getElementById('adminOverlay').classList.remove('open');
  document.body.style.overflow = '';
}

// ─── TAB SWITCHING ───────────────────────────────────────────────────────────
function switchTab(name) {
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.a-tab').forEach(b => b.classList.remove('active'));
  document.getElementById('tab-' + name).classList.add('active');
  // The legacy handler relied on `event.target`; we look up the matching tab
  // button explicitly so it works regardless of how it's invoked.
  const tab = document.querySelector(`.a-tab[data-tab="${name}"]`)
           || Array.from(document.querySelectorAll('.a-tab'))
                .find(b => b.textContent.trim().toLowerCase().includes(name));
  if (tab) tab.classList.add('active');
  if (name === 'manage') UI.renderAdminList();
}

// ─── ADD VIDEO FORM ──────────────────────────────────────────────────────────
function onYtIdChange() {
  const id = document.getElementById('f-ytid').value.trim();
  const customThumb = document.getElementById('f-thumb').value.trim();
  if (!customThumb && id) showThumbPreview(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`);
}

function onThumbChange() {
  const url = document.getElementById('f-thumb').value.trim();
  if (url) showThumbPreview(url);
  else onYtIdChange();
}

function showThumbPreview(url) {
  const img = document.getElementById('thumbPreviewImg');
  const txt = document.getElementById('thumbPreviewText');
  if (!img || !txt) return;
  img.src = url;
  img.style.display = 'block';
  txt.style.display = 'none';
}

function saveVideo() {
  const title  = document.getElementById('f-title').value.trim();
  const ytId   = document.getElementById('f-ytid').value.trim();
  const cats   = getCatChecklistValues('f');
  const ratio  = document.getElementById('f-ratio').value || '16:9';
  const thumb  = document.getElementById('f-thumb').value.trim();
  const desc   = document.getElementById('f-desc').value.trim();
  const durRaw = document.getElementById('f-dur').value.trim();
  const dur    = durRaw || '0:08';
  const author = document.getElementById('f-author').value.trim();
  const tags   = document.getElementById('f-tags').value.split(',').map(t => t.trim()).filter(Boolean);

  if (!title) { UI.showToast('⚠ Please enter a title.'); return; }
  if (!ytId)  { UI.showToast('⚠ Please enter a YouTube Video ID.'); return; }
  if (!cats.length) { UI.showToast('⚠ Please pick at least one category.'); return; }

  const newVid = {
    id: UI.uid(),
    title,
    ytId,
    category:   cats[0],
    categories: cats.slice(),
    ratio,
    thumb,
    desc,
    duration: dur,
    author,
    tags
  };

  // New videos go to the front and into both the working array and the
  // user-added list so they survive reloads.
  window.App.videos.unshift(newVid);
  window.App.userVideos.unshift(newVid);
  Storage.saveUserVideos(window.App.userVideos);

  UI.renderGrid();
  UI.renderAdminList();
  UI.updateStats();
  UI.showToast('✅ Video added successfully!');

  // Reset form
  ['f-title', 'f-ytid', 'f-thumb', 'f-desc', 'f-author', 'f-tags'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  // Reset duration to the default 0:08.
  const durEl = document.getElementById('f-dur');
  if (durEl) durEl.value = '0:08';
  // Reset the checklist (no boxes checked) and the new-category input.
  addFormSelection = [];
  renderCatChecklist('f', []);
  const newCatEl = document.getElementById('f-cat-new');
  if (newCatEl) newCatEl.value = '';
  document.getElementById('thumbPreviewImg').style.display = 'none';
  document.getElementById('thumbPreviewText').style.display = '';
}

// ─── DELETE VIDEO ────────────────────────────────────────────────────────────
function deleteVideo(id) {
  if (!confirm('Delete this video?')) return;

  window.App.videos = window.App.videos.filter(v => v.id !== id);
  window.App.userVideos = window.App.userVideos.filter(v => v.id !== id);
  Storage.saveUserVideos(window.App.userVideos);

  Preview.destroy(id);

  UI.renderGrid();
  UI.renderAdminList();
  UI.updateStats();
  UI.showToast('🗑 Video deleted.');
}

function clearAllVideos() {
  if (!confirm('This will delete ALL videos. Are you sure?')) return;

  // Destroy any hover-preview players that were attached to the cards.
  window.App.videos.forEach(v => Preview.destroy(v.id));

  window.App.videos = [];
  window.App.userVideos = [];
  Storage.saveUserVideos(window.App.userVideos);

  UI.renderGrid();
  UI.renderAdminList();
  UI.updateStats();
  UI.showToast('All videos cleared.');
}

// ─── EDIT MODAL ──────────────────────────────────────────────────────────────
function openEditModal(id) {
  const v = window.App.videos.find(x => x.id === id);
  if (!v) return;
  editingId = id;

  document.getElementById('e-id').value     = id;
  document.getElementById('e-title').value  = v.title;
  document.getElementById('e-ratio').value  = v.ratio || '16:9';
  document.getElementById('e-ytid').value   = v.ytId;
  document.getElementById('e-thumb').value  = v.thumb || '';
  document.getElementById('e-desc').value   = v.desc || '';
  document.getElementById('e-dur').value    = v.duration || '0:08';
  document.getElementById('e-author').value = v.author || '';
  document.getElementById('e-tags').value   = (v.tags || []).join(', ');

  // Build the checklist with the video's full category set pre-checked.
  // Primary category first, then any extras (deduped, in stored order).
  const selected = [];
  const seen = new Set();
  const all = [v.category, ...(v.categories || [])];
  for (const c of all) {
    if (!c || seen.has(c.toLowerCase())) continue;
    seen.add(c.toLowerCase());
    selected.push(c);
  }
  editFormSelection = selected.slice();
  renderCatChecklist('e', selected);

  document.getElementById('editModal').classList.add('open');
}

function closeEditModal() {
  document.getElementById('editModal').classList.remove('open');
  editingId = null;
}

function saveEdit() {
  if (!editingId) return;
  const idx = window.App.videos.findIndex(v => v.id === editingId);
  if (idx === -1) return;

  const cats   = getCatChecklistValues('e');
  const durRaw = document.getElementById('e-dur').value.trim();

  if (!cats.length) { UI.showToast('⚠ Please pick at least one category.'); return; }

  window.App.videos[idx] = {
    ...window.App.videos[idx],
    title:      document.getElementById('e-title').value.trim(),
    category:   cats[0],
    categories: cats.slice(),
    ratio:      document.getElementById('e-ratio').value || '16:9',
    ytId:       document.getElementById('e-ytid').value.trim(),
    thumb:      document.getElementById('e-thumb').value.trim(),
    desc:       document.getElementById('e-desc').value.trim(),
    duration:   durRaw || '0:08',
    author:     document.getElementById('e-author').value.trim(),
    tags:       document.getElementById('e-tags').value.split(',').map(t => t.trim()).filter(Boolean)
  };

  // Mirror into the user-videos bucket if this entry is user-added.
  const userIdx = window.App.userVideos.findIndex(v => v.id === editingId);
  if (userIdx !== -1) {
    window.App.userVideos[userIdx] = window.App.videos[idx];
    Storage.saveUserVideos(window.App.userVideos);
  }

  // Destroy old preview player so it rebuilds with the new ytId.
  Preview.destroy(editingId);

  UI.renderGrid();
  UI.renderAdminList();
  closeEditModal();
  UI.showToast('✅ Video updated!');
}

// ─── CATEGORY CHECKLIST ──────────────────────────────────────────────────────
/**
 * Returns the full list of category options to render in the checklist:
 * built-in defaults first (in declared order), then any admin-added custom
 * categories (alphabetical for stable display), deduped case-insensitively.
 */
function getCategoryOptions() {
  const out = [];
  const seen = new Set();
  DEFAULT_CATEGORIES.forEach(c => {
    const key = c.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  });
  customCategories.slice().sort((a, b) => a.localeCompare(b)).forEach(c => {
    const key = c.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  });
  return out;
}

/**
 * Render the checklist for a given form (prefix 'f' for Add, 'e' for Edit).
 * Rebuilds the container's innerHTML from the current options + selections.
 * The cache variables (addFormSelection / editFormSelection) hold the live
 * state so we can preserve selections across re-renders.
 */
function renderCatChecklist(prefix, selected) {
  const cont = document.getElementById(prefix + '-cat-list');
  if (!cont) return;
  const opts = getCategoryOptions();
  const selLower = new Set((selected || []).map(s => s.toLowerCase()));

  cont.innerHTML = opts.map(c => {
    const checked = selLower.has(c.toLowerCase());
    return `<label class="cat-checklist-item${checked ? ' checked' : ''}">
      <input type="checkbox" value="${escapeAttr(c)}"${checked ? ' checked' : ''}
             onchange="Admin.onCatToggle('${prefix}', this)" />
      <span>${escapeHtml(c)}</span>
    </label>`;
  }).join('');
}

/**
 * Persist the new checked-state of one checkbox into the matching cache
 * variable and toggle the .checked class on its parent label.
 */
function onCatToggle(prefix, input) {
  const value = input.value;
  const cache = prefix === 'f' ? addFormSelection : editFormSelection;
  const idx = cache.findIndex(c => c.toLowerCase() === value.toLowerCase());
  if (input.checked) {
    if (idx === -1) cache.push(value);
  } else if (idx !== -1) {
    cache.splice(idx, 1);
  }
  const label = input.closest('.cat-checklist-item');
  if (label) label.classList.toggle('checked', input.checked);
}

/**
 * Read the currently-checked categories for a form. Order follows the
 * declared options order (built-in first, then custom alphabetical), so the
 * primary category is stable.
 */
function getCatChecklistValues(prefix) {
  const cont = document.getElementById(prefix + '-cat-list');
  if (!cont) return [];
  const out = [];
  cont.querySelectorAll('input[type="checkbox"]').forEach(cb => {
    if (cb.checked) out.push(cb.value);
  });
  return out;
}

/**
 * Add a new category from the "Add new category" input next to either the
 * Add form or the Edit form. Validates, dedupes case-insensitively, persists,
 * and re-renders BOTH checklists so the new option appears immediately in
 * whichever form the user is currently using.
 */
function addCategory(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const raw = input.value.trim();
  if (!raw) { UI.showToast('⚠ Type a category name first.'); return; }
  if (raw.length > 30) { UI.showToast('⚠ Category name is too long (max 30 chars).'); return; }

  const opts = getCategoryOptions();
  if (opts.some(c => c.toLowerCase() === raw.toLowerCase())) {
    UI.showToast('⚠ That category already exists.');
    return;
  }

  customCategories.push(raw);
  Storage.saveCustomCategories(customCategories);

  // Re-render both forms with their current selections preserved.
  renderCatChecklist('f', addFormSelection);
  renderCatChecklist('e', editFormSelection);

  input.value = '';
  UI.showToast(`✅ Category "${raw}" added.`);
}

/**
 * Helper used by youtube-fetcher: check the box for a named category in the
 * Add form. Falls back silently if the category doesn't exist (e.g. the admin
 * removed it). No-op if the form isn't currently rendered.
 */
function checkCategoryInForm(category) {
  if (!category) return;
  addFormSelection.push(category);
  // Dedupe in case it's already selected.
  const seen = new Set();
  addFormSelection = addFormSelection.filter(c => {
    const k = c.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  renderCatChecklist('f', addFormSelection);
}

// Tiny escape helpers for the rendered checklist markup.
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}
function escapeAttr(s) { return escapeHtml(s); }

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.Admin = {
  open: openAdmin,
  close: closeAdmin,
  switchTab,
  saveVideo,
  deleteVideo,
  clearAllVideos,
  openEditModal,
  closeEditModal,
  saveEdit,
  onYtIdChange,
  onThumbChange,
  onCatToggle,
  addCategory,
  checkCategoryInForm
};
