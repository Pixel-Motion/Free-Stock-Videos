/* ─────────────────────────────────────────────────────────────────────────────
 * lightbox-player.js
 * Owns the YouTube IFrame Player used inside the lightbox (#lbPlayer).
 *
 * Why this module exists:
 *   The lightbox used to load YouTube by setting <iframe src="…embed/…?…">.
 *   That works for autoplay, but gives us no programmatic handle — we
 *   can't seek, can't subscribe to onStateChange, and can't reliably loop.
 *   The user wants continuous seamless looping with no black flash, so
 *   we drive the iframe through the YouTube IFrame Player API (YT.Player).
 *
 * Strategy:
 *   1. Construct ONE YT.Player bound to #lbPlayer. Reuse it for every
 *      video the user opens — loadVideoById() swaps content without
 *      re-creating the iframe, so there's no DOM churn per video.
 *   2. Player vars + per-video setOption:
 *        loop: 1, playlist: <videoId>
 *      This is the YouTube-recommended way to loop a single video.
 *      YouTube treats `loop: 1` as "loop the playlist", and a single-
 *      item playlist is just the video itself.
 *   3. Fallback: onStateChange with data === YT.PlayerState.ENDED
 *      immediately calls seekTo(0) + playVideo(). This catches any edge
 *      case where YouTube ignores the playerVars (region, embed policy,
 *      short clips, etc.) so the loop is bullet-proof.
 *   4. open() stops the previous player before loading the new one.
 *      close() calls stopVideo() so the iframe goes silent, but keeps
 *      the player alive (cheap, ready for next open). destroy() is
 *      only called on full teardown — e.g. before the page unloads.
 *
 * Side benefits:
 *   • No black frame between loops — YT's internal buffer fills the gap.
 *   • Single iframe means a single resource, not one-per-video.
 *   • No DOM reflows when swapping videos.
 * ──────────────────────────────────────────────────────────────────────────── */

const YT_API_SRC = 'https://www.youtube.com/iframe_api';

let player           = null;   // YT.Player instance bound to #lbPlayer
let playerReady      = false;  // has onReady fired?
let apiLoaded        = false;
let apiLoading       = false;
let apiReady         = false;
const pendingOps     = [];     // callbacks to run once YT API is ready

// Remember which video is currently loaded so we don't re-load it when
// the user re-opens the same lightbox (avoids restarting playback).
let currentVideoId   = null;

function ensureApi() {
  if (apiLoaded || apiLoading) return;
  apiLoading = true;
  const s = document.createElement('script');
  s.src = YT_API_SRC;
  s.async = true;
  s.onerror = () => {
    console.error('[LightboxPlayer] YouTube IFrame API failed to load.');
    apiLoading = false;
    apiLoaded = false;
  };
  document.head.appendChild(s);
  apiLoaded = true;
}

window.onYouTubeIframeAPIReady = (function (existing) {
  return function () {
    // Chain any pre-existing handler (preview.js installs one).
    if (typeof existing === 'function') {
      try { existing(); } catch (e) { /* swallow */ }
    }
    apiReady = true;
    const q = pendingOps.splice(0, pendingOps.length);
    q.forEach(fn => { try { fn(); } catch (e) { console.error('[LightboxPlayer] queued op failed', e); } });
    // If a player was requested before the API was ready, build it now.
    if (!player) tryBuildPlayer();
  };
})(window.onYouTubeIframeAPIReady);

/**
 * Construct the YT.Player bound to #lbPlayer, exactly once per page.
 * Safe to call repeatedly — guards against double-init.
 *
 * Note: the host element is a <div>, NOT an <iframe>. The YT IFrame
 * Player API builds its own iframe inside whatever element you pass.
 * We pass a <div> so the API owns the iframe entirely, and we can
 * later swap content via loadVideoById() without touching the DOM.
 */
function tryBuildPlayer() {
  if (player) return;
  const host = document.getElementById('lbPlayer');
  if (!host) return;

  try {
    player = new YT.Player(host, {
      // No `videoId` here — we use loadVideoById() per video so the
      // iframe is created empty and the first open() drives content.
      playerVars: {
        autoplay: 1,
        controls: 1,
        rel: 0,
        modestbranding: 1,
        iv_load_policy: 3,
        playsinline: 1,
        enablejsapi: 1
        // `loop` and `playlist` are re-applied per-video inside open()
        // because they depend on the current video id.
      },
      events: {
        onReady: (e) => {
          playerReady = true;

          // Anything queued while we were waiting for onReady (calls to
          // open() that hit the "player not ready" branch) now runs.
          // We splice FIRST so any re-entrant open() calls inside these
          // ops land in a fresh, empty queue.
          const q = pendingOps.splice(0, pendingOps.length);
          q.forEach(fn => { try { fn(); } catch (err) { console.error('[LightboxPlayer] queued op failed', err); } });
        },
        onStateChange: (e) => {
          // Seamless-loop fallback. YouTube usually honours
          // {loop:1, playlist:<id>}, but for very short clips (<4s),
          // region restrictions, or specific embed policies, the native
          // loop sometimes stops. Catch ENDED and restart manually —
          // player.seekTo(0) + playVideo() is sub-frame, so the user
          // sees no black gap.
          if (e.data === YT.PlayerState.ENDED && currentVideoId) {
            try {
              e.target.seekTo(0, true);
              const r = e.target.playVideo();
              if (r && typeof r.catch === 'function') r.catch(() => {});
            } catch (err) { /* player gone, ignore */ }
          }
        },
        onError: (e) => {
          console.warn('[LightboxPlayer] YT error:', e && e.data);
        }
      }
    });
  } catch (err) {
    console.error('[LightboxPlayer] Failed to construct YT.Player', err);
    player = null;
  }
}

/**
 * Load (or swap to) `videoId` and start playing immediately.
 * Reuses the existing player if one is alive — only the content changes,
 * never the iframe.
 *
 * If a different video was playing before, we explicitly stop it first
 * (per spec: "stop the previous player completely before starting the
 * new one"). Calling stopVideo() halts audio + video instantly, then
 * loadVideoById() loads the new content and autoplay=1 kicks it off.
 */
function open(video) {
  if (!video || !video.ytId) return;

  ensureApi();

  const load = () => {
    tryBuildPlayer();

    if (!player || !playerReady) {
      // Player not ready yet — queue the load for after onReady fires.
      pendingOps.push(() => loadVideoNow(video));
      return;
    }
    loadVideoNow(video);
  };

  if (apiReady) load();
  else pendingOps.push(load);
}

function loadVideoNow(video) {
  if (!player || !playerReady || !YT || !YT.Player) return;

  // Same video? Just make sure it's playing (resume after pause).
  if (currentVideoId === video.ytId) {
    try { player.playVideo(); } catch (e) {}
    return;
  }

  // Stop the previous player completely before loading the new one.
  // Spec: "If another video is opened, stop the previous player
  // completely before starting the new one."
  if (currentVideoId && currentVideoId !== video.ytId) {
    try {
      player.stopVideo();        // halts audio + resets to first frame
    } catch (e) { /* ignore */ }
  }

  currentVideoId = video.ytId;

  // Load with native looping enabled. Per YouTube docs, looping a
  // single video requires BOTH `loop: 1` AND `playlist: <videoId>`
  // (YouTube interprets loop as "loop the playlist" and an empty/
  // missing playlist disables looping entirely).
  try {
    player.loadVideoById({
      videoId: video.ytId,
      startSeconds: 0,
      suggestedQuality: 'hd720'
    });
  } catch (err) {
    console.error('[LightboxPlayer] loadVideoById failed', err);
    return;
  }

  // Re-apply the per-video loop params. YT.Player doesn't have a
  // setter for playerVars, so we use the runtime setOption() API
  // (the documented way to mutate playerVars after construction).
  // Per YouTube docs, looping a single video requires BOTH loop=1
  // AND playlist=<videoId> — the player treats loop as "loop the
  // playlist" and an empty/missing playlist disables looping entirely.
  try {
    player.setOption('loop', 1);
    player.setOption('playlist', video.ytId);
  } catch (e) {
    // Older browsers / API versions may not support setOption — the
    // onStateChange fallback in the constructor will still loop, so
    // this is non-fatal.
  }
}

/**
 * Stop playback without destroying the player. Keeps the iframe in
 * place so the next open() is instant.
 */
function close() {
  if (player && playerReady) {
    try { player.stopVideo(); } catch (e) {}
  }
  currentVideoId = null;
}

/**
 * Full teardown. Called from app unload or explicit cleanup.
 */
function destroy() {
  if (player) {
    try { player.destroy(); } catch (e) {}
    player = null;
  }
  playerReady    = false;
  currentVideoId = null;
  // apiLoaded/apiReady are intentionally left as-is — once loaded,
  // they stay loaded for the rest of the page lifetime.
}

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.LightboxPlayer = { open, close, destroy };