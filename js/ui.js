/* ─────────────────────────────────────────────────────────────────────────────
 * ui.js
 * All rendering functions.
 *
 *   • renderGrid()         – builds the video cards using a DocumentFragment
 *                            so we touch the live DOM exactly once per render.
 *   • renderAdminList()    – builds the admin "Manage Videos" list.
 *   • renderCategoryPills() – rebuilds the filter pills row.
 *   • updateStats()        – refreshes admin-panel counters.
 *   • showEmptyState()     – friendly message when filters yield no results.
 *   • showToast(msg)       – reusable toast popup (was inline in the old app).
 *
 * Performance notes:
 *   • We use a single DocumentFragment for the grid; the live grid is replaced
 *     in one reflow.
 *   • Thumbnails use loading="lazy" so off-screen cards don't fetch images.
 *   • Card hover events are attached per-card (mirroring legacy behavior).
 *     Switching to full delegation would change hover timing semantics, so we
 *     keep it the same — the cost is O(visible-cards), not O(total-cards).
 * ──────────────────────────────────────────────────────────────────────────── */

function getThumb(v) {
  return v.thumb && v.thumb.trim() ? v.thumb : `https://i.ytimg.com/vi/${v.ytId}/hqdefault.jpg`;
}

function showToast(msg, dur = 2500) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), dur);
}

function uid() {
  return 'v' + Date.now() + Math.random().toString(36).slice(2, 6);
}

// ─── NO-RESULTS / EMPTY STATE ───────────────────────────────────────────────
function showEmptyState(gridEl) {
  gridEl.innerHTML = `
    <div class="no-results">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
        <circle cx="11" cy="11" r="8"/>
        <path d="m21 21-4.35-4.35"/>
      </svg>
      No videos found. Try a different search or add videos via Admin Panel.
    </div>`;
}

// ─── VIDEO CARDS ────────────────────────────────────────────────────────────
function buildCard(v) {
  const card = document.createElement('div');
  // Default missing ratio to 16:9 (back-compat for entries that predate
  // the field). Orientation has its own explicit field for clarity —
  // the spec recommends storing orientation explicitly rather than
  // inferring it at render time, so all UI/render code can read v.orientation
  // directly. We still fall back to v.ratio for old data that lacks the
  // field, so the catalog never breaks.
  const ratio = v.ratio || '16:9';
  const initialIsPortrait = (v.orientation === 'portrait') || (ratio === '9:16' && v.orientation !== 'landscape');

  card.className = 'video-card ratio-' + ratio.replace(':', '-') +
                   (initialIsPortrait ? ' is-portrait' : ' is-landscape');
  card.setAttribute('data-id', v.id);
  card.setAttribute('data-ratio', ratio);
  if (v.orientation) card.setAttribute('data-orientation', v.orientation);

  const thumbUrl = getThumb(v);

  // Two <img> children of .thumbnail-container, per spec:
  //   .thumbnail-bg    → blurred backdrop (portrait cards ONLY — landscape
  //                      cards have nothing to blur against, so the bg is
  //                      not rendered at all to avoid the wasted download)
  //   .thumbnail-main  → the centered image (fills the box on landscape,
  //                      contained at 92% height on portrait)
  // Both images share the same parent container and the parent's
  // overflow:hidden is what clips them. No more ::before pseudo-element
  // + custom-property dance.
  const bgHtml = initialIsPortrait
    ? `<img src="${thumbUrl}" alt="" aria-hidden="true" loading="lazy" class="thumbnail-bg" />`
    : '';
  card.innerHTML = `
    <div class="thumbnail-container${initialIsPortrait ? ' portrait' : ''}">
      ${bgHtml}
      <img src="${thumbUrl}" alt="${v.title}" loading="lazy" class="thumbnail-main" />
      <div class="preview-layer" id="prev-${v.id}"></div>
      <div class="live-badge">● PREVIEW</div>
      <div class="play-icon">
        <svg viewBox="0 0 60 60" fill="none">
          <circle cx="30" cy="30" r="30" fill="rgba(108,99,255,0.85)"/>
          <polygon points="24,18 46,30 24,42" fill="white"/>
        </svg>
      </div>
      <div class="hover-overlay"></div>
      <div class="duration-badge">${v.duration || '--'}</div>
      <div class="ratio-badge">${ratio === '9:16' ? '📱 9:16' : '🖥 16:9'}</div>
    </div>
    <div class="card-info">
      <div class="card-title">${v.title}</div>
      <div class="card-meta">
        <span>${v.author || 'Unknown'}</span>
        <span class="card-cat">${v.category}</span>
      </div>
    </div>`;

  // Refine the aspect classification once the actual image bytes have
  // loaded. YouTube's CDN serves 4:3 thumbs for BOTH landscape and
  // portrait videos (it crops portraits to fit a 4:3 box), so for
  // videos whose `orientation` (or `ratio`) is portrait we keep the
  // portrait presentation regardless of the CDN image's natural
  // dimensions. For videos marked landscape, we still sanity-check
  // the image dimensions and override to portrait if someone uploaded
  // a portrait thumbnail (so the card looks correct even with bad data).
  const mainImg = card.querySelector('.thumbnail-main');
  if (mainImg) {
    mainImg.addEventListener('load', () => {
      if (!mainImg.naturalWidth || !mainImg.naturalHeight) return;
      const imageIsPortrait = mainImg.naturalHeight > mainImg.naturalWidth;
      const cardEl = card;
      const containerEl = card.querySelector('.thumbnail-container');
      if (imageIsPortrait) {
        cardEl.classList.add('is-portrait');
        cardEl.classList.remove('is-landscape');
        if (containerEl) containerEl.classList.add('portrait');
      } else if (!initialIsPortrait) {
        // Only force landscape if the data didn't already say portrait.
        // (We never demote a 9:16 video to landscape based on the CDN
        // thumb alone — YouTube lies about portrait videos.)
        cardEl.classList.add('is-landscape');
        cardEl.classList.remove('is-portrait');
        if (containerEl) containerEl.classList.remove('portrait');
      }
    }, { once: true });
  }

  card.addEventListener('mouseenter', () => Preview.start(v));
  card.addEventListener('mouseleave', () => Preview.stop(v));
  card.addEventListener('click',      () => Lightbox.open(v));
  return card;
}

function renderGrid() {
  const grid = document.getElementById('videoGrid');
  if (!grid) return;

  // Tear down any active hover players before we wipe the DOM. Otherwise
  // the YT iframes stay alive on detached nodes and leak memory + audio.
  if (window.Preview && Preview.destroyAll) Preview.destroyAll();

  const list = Search.filterVideos(window.App.videos);

  if (!list.length) {
    showEmptyState(grid);
    renderCategoryPills();
    updateStats();
    return;
  }

  // Build off-DOM, then attach in one go.
  const frag = document.createDocumentFragment();
  for (let i = 0; i < list.length; i++) frag.appendChild(buildCard(list[i]));

  grid.innerHTML = '';
  grid.appendChild(frag);

  renderCategoryPills();
  updateStats();
}

// ─── CATEGORY PILLS ──────────────────────────────────────────────────────────
function renderCategoryPills() {
  const cont = document.getElementById('categoryPills');
  if (!cont) return;
  const cats = Search.getCategories(window.App.videos);
  cont.innerHTML = cats.map(c => `
    <div class="pill ${Search.currentFilter === c ? 'active' : ''}"
         data-cat="${c}"
         onclick="Search.filterCategory('${c}')">
      ${c === 'all' ? 'All Videos' : c}
    </div>`).join('');
}

// ─── RATIO PILLS ─────────────────────────────────────────────────────────────
// renderRatioPills removed — the ratio filter now lives in a dropdown inside
// the search bar (see js/search.js → initRatioDropdown).

// ─── ADMIN VIDEO LIST ───────────────────────────────────────────────────────
function renderAdminList() {
  const list = document.getElementById('adminVideoList');
  if (!list) return;
  const videos = window.App.videos;
  if (!videos.length) {
    list.innerHTML =
      '<p style="color:#555;text-align:center;padding:30px;">No videos yet. Add some from the Add Video tab.</p>';
    return;
  }
  list.innerHTML = videos.map(v => {
    // Show the full multi-category set when present, otherwise fall back
    // to the single primary category for legacy entries.
    const cats = (v.categories && v.categories.length) ? v.categories.join(', ') : v.category;
    return `
    <div class="admin-vid-item">
      <div class="admin-vid-thumb">
        <img src="${getThumb(v)}" alt="${v.title}" loading="lazy" />
      </div>
      <div class="admin-vid-info">
        <div class="admin-vid-title">${v.title}</div>
        <div class="admin-vid-meta">${cats} · ${v.ratio || '16:9'} · ${v.duration || '--'} · ${v.ytId}</div>
      </div>
      <div class="admin-vid-actions">
        <button class="btn-edit" onclick="Admin.openEditModal('${v.id}')">✏ Edit</button>
        <button class="btn-del"  onclick="Admin.deleteVideo('${v.id}')">🗑 Delete</button>
      </div>
    </div>`;
  }).join('');
}

// ─── STATS ──────────────────────────────────────────────────────────────────
function updateStats() {
  const total = window.App.videos.length;
  const cats  = new Set(window.App.videos.map(v => v.category)).size;
  const favs  = window.App.favourites.length;
  const t = document.getElementById('statTotal');
  const c = document.getElementById('statCats');
  const f = document.getElementById('statFavs');
  if (t) t.textContent = total;
  if (c) c.textContent = cats;
  if (f) f.textContent = favs;
}

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.UI = {
  renderGrid,
  renderAdminList,
  renderCategoryPills,
  updateStats,
  showToast,
  getThumb,
  uid,
  buildCard          // exposed so the Related-Videos module can reuse the
                     // exact same card markup + handlers (hover autoplay,
                     // click-to-open, ratio badge, etc.)
};