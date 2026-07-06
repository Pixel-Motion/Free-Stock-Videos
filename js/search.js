/* ─────────────────────────────────────────────────────────────────────────────
 * search.js
 * In-memory search + category + ratio filtering.
 *
 * Critical contract:
 *   • NEVER search the DOM. Always operate on the video array in memory.
 *   • Filter chain runs on a fresh pass per query — fast for tens of thousands
 *     of items because it's a single linear scan with early-out string ops.
 *
 * Three independent filter dimensions:
 *   • category — 'all' | 'Nature' | 'City' | etc.
 *   • ratio    — 'all' | '16:9' | '9:16'  (landscape vs portrait / shorts)
 *   • query    — free-text search across title, category, tags, description
 *
 * Exposes:
 *   • filterVideos(videos, opts) → array
 *   • handleSearch()             – read input, update header, re-render
 *   • filterCategory(cat)        – switch category, reset search + ratio=all
 *   • filterRatio(ratio)         – switch ratio, reset search
 *   • getCategories(videos)      – unique category list (used by pills)
 *   • getRatios(videos)          – list of ratios present ('all' + uniques)
 * ──────────────────────────────────────────────────────────────────────────── */

let currentFilter  = 'all';   // 'all' | <category>
let currentRatio   = '16:9';  // 'all' | '16:9' | '9:16'  (16:9 is the default selection shown in the dropdown)
let currentSearchQ = '';

/**
 * Filter the in-memory list. Allocation-free when no filters are active.
 *
 * `query` matches against title, category, tags and description — same fields
 * the legacy implementation searched.
 *
 * `ratio` matches against v.ratio. Videos without a `ratio` field default
 * to "16:9" so older catalog entries don't disappear when "Landscape" is
 * selected — same backward-compatible behavior as before.
 */
function filterVideos(videos, {
  category = currentFilter,
  ratio    = currentRatio,
  query    = currentSearchQ
} = {}) {
  const q = (query || '').trim().toLowerCase();
  const hasFilter = category && category !== 'all';
  const hasRatio  = ratio && ratio !== 'all';
  const hasQuery  = q.length > 0;
  if (!hasFilter && !hasRatio && !hasQuery) return videos;

  const out = [];
  for (let i = 0; i < videos.length; i++) {
    const v = videos[i];

    if (hasFilter && v.category !== category) continue;

    if (hasRatio) {
      // Default to 16:9 for older entries that don't carry a ratio yet.
      const vr = v.ratio || '16:9';
      if (vr !== ratio) continue;
    }

    if (hasQuery) {
      if (
        !v.title.toLowerCase().includes(q) &&
        !v.category.toLowerCase().includes(q) &&
        !(v.tags || []).some(t => t.toLowerCase().includes(q)) &&
        !(v.desc || '').toLowerCase().includes(q) &&
        !(v.description || '').toLowerCase().includes(q)
      ) {
        continue;
      }
    }
    out.push(v);
  }
  return out;
}

/**
 * Unique category list for the pills, prefixed with 'all'.
 */
function getCategories(videos) {
  return ['all', ...new Set(videos.map(v => v.category))];
}

/**
 * Ratios present in the catalog. Always returns ['all', '16:9', '9:16']
 * (in that order) when at least one video uses each ratio, otherwise the
 * full set defaults to just 'all' + whatever ratios exist.
 */
function getRatios(videos) {
  const present = new Set(videos.map(v => v.ratio || '16:9'));
  const out = ['all'];
  if (present.has('16:9')) out.push('16:9');
  if (present.has('9:16')) out.push('9:16');
  // Any other unexpected ratio goes at the end so it's still discoverable.
  present.forEach(r => { if (r !== '16:9' && r !== '9:16') out.push(r); });
  return out;
}

// ─── EVENT HANDLERS (wired in app.js after DOM ready) ───────────────────────
function handleSearch() {
  const input = document.getElementById('searchInput');
  currentSearchQ = input ? input.value : '';
  updateSectionTitle();
  if (window.UI) window.UI.renderGrid();
}

function filterCategory(cat) {
  currentFilter = cat;
  currentSearchQ = '';
  // Intentionally do NOT reset currentRatio — per user choice, picking a
  // category preserves the dropdown's current ratio selection.
  const input = document.getElementById('searchInput');
  if (input) input.value = '';
  updateSectionTitle();
  if (window.UI) window.UI.renderGrid();
}

function filterRatio(ratio) {
  currentRatio = ratio;
  currentSearchQ = '';
  const input = document.getElementById('searchInput');
  if (input) input.value = '';
  updateSectionTitle();
  if (window.UI) window.UI.renderGrid();
}

function updateSectionTitle() {
  const title = document.getElementById('sectionTitle');
  if (!title) return;
  if (currentSearchQ) {
    title.textContent = `🔍 Results for "${currentSearchQ}"`;
  } else {
    const parts = [];
    if (currentFilter !== 'all') parts.push('📂 ' + currentFilter);
    // 16:9 is the implicit default shown in the dropdown — suppress its badge
    // so the first-load title isn't noisy. Show the badge for any non-default.
    if (currentRatio !== 'all' && currentRatio !== '16:9') parts.push('📐 ' + currentRatio);
    title.textContent = parts.length ? parts.join('  ·  ') : '🎬 Featured Videos';
  }
}

// ─── RATIO DROPDOWN (lives inside .search-bar) ─────────────────────────────
// Compact label is what the trigger button shows ("16:9", "9:16", "All").
// Full label is what each option inside the dropdown panel says.
const RATIO_LABELS_COMPACT = {
  '16:9': '16:9',
  '9:16': '9:16',
  'all' : 'All'
};
const RATIO_LABELS_FULL = {
  '16:9': 'Landscape (16:9)',
  '9:16': 'Portrait (9:16)',
  'all' : 'All Ratios'
};

/**
 * Sync the dropdown trigger label + the active-option highlight with the
 * current ratio state. Call after any code path that mutates currentRatio.
 */
function renderRatioTrigger() {
  const lbl = document.getElementById('ratioTriggerLabel');
  if (lbl) lbl.textContent = RATIO_LABELS_COMPACT[currentRatio] || RATIO_LABELS_COMPACT['16:9'];
  document.querySelectorAll('#ratioPanel .ratio-option').forEach(el => {
    el.classList.toggle('active', el.dataset.value === currentRatio);
  });
}

function toggleRatioDropdown(force) {
  const trigger = document.getElementById('ratioTrigger');
  const panel   = document.getElementById('ratioPanel');
  if (!trigger || !panel) return;
  const willOpen = typeof force === 'boolean' ? force : panel.hasAttribute('hidden');
  panel.hidden = !willOpen;
  trigger.setAttribute('aria-expanded', String(willOpen));
}

function initRatioDropdown() {
  const trigger = document.getElementById('ratioTrigger');
  const panel   = document.getElementById('ratioPanel');
  if (!trigger || !panel) return;

  // Set initial label + active option to match currentRatio.
  renderRatioTrigger();

  // Toggle on trigger click (stopPropagation so the document click listener
  // below doesn't immediately close it again).
  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleRatioDropdown();
  });

  // Selecting an option updates state, re-renders the grid, and closes.
  panel.addEventListener('click', (e) => {
    const opt = e.target.closest('.ratio-option');
    if (!opt) return;
    const value = opt.dataset.value;
    if (!value || value === currentRatio) { toggleRatioDropdown(false); return; }
    Search.filterRatio(value);          // mutates currentRatio + re-renders grid
    renderRatioTrigger();
    toggleRatioDropdown(false);
  });

  // Click anywhere outside the dropdown closes it.
  document.addEventListener('click', (e) => {
    const dd = document.getElementById('ratioDropdown');
    if (dd && !dd.contains(e.target)) toggleRatioDropdown(false);
  });

  // Esc closes (overlay Esc handler in app.js also runs, harmless).
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toggleRatioDropdown(false);
  });
}

document.addEventListener('DOMContentLoaded', initRatioDropdown);

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.Search = {
  filterVideos,
  getCategories,
  getRatios,
  handleSearch,
  filterCategory,
  filterRatio,
  renderRatioTrigger,
  get currentFilter()  { return currentFilter; },
  get currentQuery()   { return currentSearchQ; },
  get currentRatio()   { return currentRatio; }
};
