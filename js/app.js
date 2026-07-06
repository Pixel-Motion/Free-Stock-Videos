/* ─────────────────────────────────────────────────────────────────────────────
 * app.js
 * Application bootstrap.
 *
 * Responsibilities (and ONLY these):
 *   1. Migrate stored data to the current data version.
 *   2. fetch("data/videos.json") once, store in memory.
 *   3. Merge default videos + user-added videos into the working array.
 *   4. Initialise settings + favourites.
 *   5. Wire global keyboard handlers.
 *   6. Render the initial grid + apply site identity.
 *
 * The working dataset (App.videos) is what every other module reads from.
 * It is NEVER re-fetched; it is mutated in-place by Admin when a video is
 * added / edited / deleted.
 * ──────────────────────────────────────────────────────────────────────────── */

window.App = {
  videos: [],         // default + user-added, working array
  userVideos: [],     // user-added only (persisted)
  favourites: [],     // ids, persisted
  ready: false
};

async function bootstrap() {
  // 1. Migrate stale localStorage if data version changed.
  Storage.migrateIfNeeded();

  // 2. Load user-only state from localStorage.
  window.App.userVideos = Storage.loadUserVideos();
  window.App.favourites = Storage.loadFavs();

  // 3. Initialise settings (reads from localStorage too).
  Settings.init();
  Settings.applySiteIdentity();

  // 4. Fetch the default catalog exactly once.
  //
  // CRITICAL: This MUST succeed for the app to behave correctly. If fetch()
  // fails (e.g. you opened index.html via file://, or you served the folder
  // from a directory that doesn't include data/), the bundled defaults
  // never appear — which is exactly the symptom users hit when "only
  // manually-added videos show up". So we:
  //   • log the URL we tried
  //   • log the failure reason
  //   • write the error into the grid so it's visible, not silent.
  let defaults = [];
  try {
    const url = 'data/videos.json';
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
    const text = await res.text();
    try {
      defaults = JSON.parse(text);
    } catch (parseErr) {
      throw new Error('videos.json is not valid JSON: ' + parseErr.message);
    }
    if (!Array.isArray(defaults)) {
      throw new Error('videos.json must be an array, got ' + typeof defaults);
    }
    console.log('[App] Loaded', defaults.length, 'default videos from', url);
  } catch (err) {
    console.error('[App] FAILED to load data/videos.json:', err);
    // Surface the error in the grid so the user knows what's wrong.
    const grid = document.getElementById('videoGrid');
    if (grid) {
      grid.innerHTML =
        '<div class="no-results" style="color:#f87171;">' +
        '⚠ Could not load <code>data/videos.json</code>.<br/>' +
        'Are you opening this via a local web server (e.g. <code>python -m http.server</code>)?<br/>' +
        '<small style="color:#888;">' + (err && err.message || err) + '</small>' +
        '</div>';
    }
  }

  // 5. Merge defaults + user-added.
  //    User-added videos come first so they appear at the top of the grid
  //    (this is the legacy behavior). Defaults are appended after.
  //
  //    De-dupe strategy:
  //      • Same `id`     → user-added copy wins (already excluded by id check).
  //      • Same `ytId`   → user-added copy wins. This prevents the same
  //                        YouTube video from showing up twice if you happen
  //                        to manually add a default through the Admin Panel.
  //      • Same `title`  → also dedupe, since two entries with identical
  //                        titles are almost certainly the same video.
  const merged = [...window.App.userVideos];
  const seenIds    = new Set(merged.map(v => v.id));
  const seenYtIds  = new Set(merged.map(v => v.ytId));
  const seenTitles = new Set(merged.map(v => (v.title || '').toLowerCase()));
  defaults.forEach(v => {
    if (seenIds.has(v.id)) return;
    if (seenYtIds.has(v.ytId)) return;
    if (v.title && seenTitles.has(v.title.toLowerCase())) return;
    merged.push(v);
    seenIds.add(v.id);
    seenYtIds.add(v.ytId);
    if (v.title) seenTitles.add(v.title.toLowerCase());
  });
  window.App.videos = merged;

  console.log('[App] Working array:', merged.length, 'videos',
              '(' + window.App.userVideos.length + ' user +',
              (merged.length - window.App.userVideos.length) + ' defaults)');

  window.App.ready = true;

  // 6. First render.
  UI.renderGrid();

  // 7. Wire globals that should run once.
  wireGlobalHandlers();

  // 8. Wire admin auth entry points (Ctrl+Shift+A + ?admin=1).
  if (window.Auth) Auth.bindEntryPoints();
}

function wireGlobalHandlers() {
  // Esc closes overlays — same behavior as before.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      Lightbox.close();
      Admin.close();
      Admin.closeEditModal();
    }
  });

  // Click-outside-to-close for overlays.
  Lightbox.bindOverlayCloseHandlers();
}

// ─── GO ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', bootstrap);