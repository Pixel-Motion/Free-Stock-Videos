/* ─────────────────────────────────────────────────────────────────────────────
 * lightbox.js
 * Full-screen player overlay.
 *
 * Preserves the original behavior:
 *   • openLightbox(v) – fills iframe, title, description, updates fav button.
 *   • closeLightbox() – hides overlay, clears iframe src, restores scroll.
 *   • openYouTube()   – opens the current video on youtube.com in a new tab.
 *   • toggleFav()     – flips the favourite state and refreshes the button.
 *
 * Favourites are persisted through Storage.saveFavs().
 * ──────────────────────────────────────────────────────────────────────────── */

let currentLightboxId = null;

function openLightbox(v) {
  currentLightboxId = v.id;
  const lb = document.getElementById('lightbox');
  if (!lb) return;

  document.getElementById('lbTitle').textContent = v.title;
  document.getElementById('lbDesc').textContent  = v.desc || v.description || '';
  updateFavBtn();
  lb.classList.add('open');
  document.body.style.overflow = 'hidden';

  // Drive the player via the YT IFrame Player API. This module owns the
  // iframe: it stops the previous video (if any), loads the new one with
  // loop:1 + playlist:<id> for native seamless looping, and falls back
  // to seekTo(0) + playVideo() on ENDED for any case YouTube refuses to
  // loop natively. The iframe itself is reused — never recreated per
  // video — so there's zero DOM churn on swap.
  if (window.LightboxPlayer && LightboxPlayer.open) {
    LightboxPlayer.open(v);
  }

  // Render "More Like This" recommendations below the player. Re-runs
  // every time openLightbox is called, so clicking a related card → its
  // own related list replaces this one without ever closing the modal.
  if (window.Related && Related.render) Related.render(v);
}

function closeLightbox() {
  const lb = document.getElementById('lightbox');
  if (!lb) return;
  lb.classList.remove('open');
  document.body.style.overflow = '';
  currentLightboxId = null;

  // Stop the player but DO NOT destroy it — destroying would force the
  // next open() to re-instantiate the YT.Player from scratch (a network
  // round-trip + iframe paint). Keeping the player alive and just calling
  // stopVideo() makes reopening the lightbox instant.
  if (window.LightboxPlayer && LightboxPlayer.close) {
    LightboxPlayer.close();
  }

  // Drop the related grid + tear down any hover-iframes it spawned, so
  // a closed lightbox isn't quietly playing audio in the background.
  if (window.Preview && Preview.destroyAll) Preview.destroyAll();
  if (window.Related && Related.clear) Related.clear();
}

function openYouTube() {
  if (!currentLightboxId) return;
  const v = window.App.videos.find(x => x.id === currentLightboxId);
  if (v) window.open(`https://www.youtube.com/watch?v=${v.ytId}`, '_blank');
}

function toggleFav() {
  if (!currentLightboxId) return;
  const favs = window.App.favourites;
  const idx = favs.indexOf(currentLightboxId);
  if (idx === -1) {
    favs.push(currentLightboxId);
    showToast('❤ Added to favourites!');
  } else {
    favs.splice(idx, 1);
    showToast('Removed from favourites.');
  }
  Storage.saveFavs(favs);
  updateFavBtn();
  if (window.UI) window.UI.updateStats();
}

function updateFavBtn() {
  const btn = document.getElementById('favBtn');
  if (!btn || !currentLightboxId) return;
  const isFav = window.App.favourites.includes(currentLightboxId);
  btn.textContent = isFav ? '❤ Favourited' : '♡ Favourite';
}

// ─── CLICK-OUTSIDE HANDLERS ──────────────────────────────────────────────────
// The original implementation registered these inline. Centralising them here
// keeps behavior identical without sprinkling listeners across files.
function bindOverlayCloseHandlers() {
  const lb  = document.getElementById('lightbox');
  const ad  = document.getElementById('adminOverlay');
  const em  = document.getElementById('editModal');
  if (lb) lb.addEventListener('click', (e) => { if (e.target === lb) closeLightbox(); });
  if (ad) ad.addEventListener('click', (e) => { if (e.target === ad && window.Admin) window.Admin.close(); });
  if (em) em.addEventListener('click', (e) => { if (e.target === em && window.Admin) window.Admin.closeEditModal(); });
}

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.Lightbox = {
  open: openLightbox,
  close: closeLightbox,
  openYouTube,
  toggleFav,
  bindOverlayCloseHandlers
};