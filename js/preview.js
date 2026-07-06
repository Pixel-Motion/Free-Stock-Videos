/* ─────────────────────────────────────────────────────────────────────────────
 * preview.js
 * Hover autoplay preview logic.
 *
 * Landscape (16:9) behavior:
 *   • When the cursor enters a card, wait HOVER_DELAY_MS before doing
 *     anything. If the cursor leaves before the delay elapses, no iframe is
 *     created and no network request is made. This stops every mouse pass
 *     across the page from spawning a YT.Player.
 *   • After the dwell, lazily load the YouTube IFrame API (once per page
 *     load) and create a YT.Player for the card. One player per card —
 *     subsequent hovers resume the existing player instead of recreating it.
 *   • The wrap starts with `opacity: 0`. It only becomes `opacity: 1` once
 *     the YT iframe is actually ready and playing — that way we never flash
 *     a black box at the user while the player is still buffering.
 *
 * Portrait (9:16) behavior (updated 2026-06):
 *   Hover autoplay is COMPLETELY DISABLED for portrait videos. Per the new
 *   spec: YT's IFrame API can't reliably render a 9:16 hover preview
 *   inside a 16:9 card frame (it has hardcoded 16:9 internal logic), and
 *   even CSS hacks produce cropped / stretched / letterboxed results.
 *
 *   So for portrait cards we do NOTHING on hover — no iframe, no DOM
 *   mutation, no JS work at all. The card's existing CSS :hover rules
 *   already provide all the visual feedback the user wants:
 *
 *     • Card lifts (transform: translateY -4px scale 1.015)
 *     • Centered play icon fades in
 *     • Subtle gradient overlay appears at the bottom
 *     • Cursor becomes pointer
 *     • Image scales slightly (the existing .thumbnail-container.portrait:hover rule)
 *
 *   Clicking the card still opens the video in the lightbox for full
 *   playback — that path uses the same YT.Player mechanism as before.
 *
 *   Net result:
 *     • Landscape cards → real YT iframe preview (unchanged)
 *     • Portrait cards  → thumbnail only, animated entirely by CSS
 *
 *   The single-active-preview rule still holds: if the mouse moves from a
 *   previewing landscape card onto a portrait card, the landscape preview
 *   is stopped (see startPreview's early-return for portrait below).
 *
 * Reads settings from window.Settings.state.
 * ──────────────────────────────────────────────────────────────────────────── */

const HOVER_DELAY_MS = 350;   // wait this long on hover before creating the player

const hoverPlayers   = Object.create(null);  // id → YT.Player
const hoverTimers    = Object.create(null);  // id → setTimeout handle
const endLoopPlayers = Object.create(null);  // id → boolean

// Track which card is currently the "active" preview. Pexels/Pixabay-style
// behavior: hovering a new card MUST pause the previously-playing one
// before the new one starts. Otherwise you can have 5 videos playing
// simultaneously, which trashes bandwidth and audio.
let activePreviewId = null;
let activePreviewV  = null;   // keep the video object so we can call stopPreview

let ytApiLoaded   = false;
let ytApiLoading  = false;
let ytApiReady    = false;
const pendingPlayers = [];

/**
 * Inject the YouTube IFrame API script once. Loaded with `async` so it
 * never blocks page render, and onerror so a blocked network surfaces
 * in the console instead of failing silently.
 */
function ensureYTApi() {
  if (ytApiLoaded || ytApiLoading) return;
  ytApiLoading = true;
  const s = document.createElement('script');
  s.src = 'https://www.youtube.com/iframe_api';
  s.async = true;
  s.onerror = () => {
    console.error('[Preview] YouTube IFrame API failed to load. Hover previews will not work.');
    ytApiLoading = false;
    ytApiLoaded = false;
  };
  document.head.appendChild(s);
  ytApiLoaded = true;
}

/**
 * Global YT API ready callback. YT looks for window.onYouTubeIframeAPIReady,
 * so we keep that exact name. Anything that tried to create a player before
 * the API was ready gets flushed here.
 */
window.onYouTubeIframeAPIReady = function () {
  ytApiReady = true;
  const q = pendingPlayers.splice(0, pendingPlayers.length);
  q.forEach(fn => { try { fn(); } catch (e) { console.error('[Preview] pending build failed', e); } });
};

/**
 * Resolve a video's orientation as 'landscape' or 'portrait'.
 *
 * Reads the explicit `v.orientation` field first (recommended in the
 * data — every video entry carries it). Falls back to `v.ratio` for
 * back-compat with old entries that predate the field.
 *
 * Same fallback chain as related.js so a card's hover-preview behavior
 * matches the recommendations it would generate in the lightbox — keeps
 * the two engines consistent.
 */
function isPortraitVideo(v) {
  if (!v) return false;
  if (v.orientation === 'portrait') return true;
  if (v.orientation === 'landscape') return false;
  const r = (v.ratio || '').toLowerCase();
  return r === '9:16' || r === '9/16' || r.indexOf('vertical') >= 0;
}

/**
 * Begin hover preview for a video card.
 *
 *   1. Honor the autoplay setting.
 *   2. PORTRAIT cards: hover autoplay is COMPLETELY DISABLED per spec.
 *      We do no work on the portrait card itself — no iframe, no DOM
 *      mutation, no scheduling. If another card was previewing, stop it
 *      so the single-active rule still holds across orientation
 *      boundaries. The card's :hover CSS handles all visual feedback
 *      (lift, play icon, gradient, cursor, image zoom).
 *   3. LANDSCAPE cards: wait HOVER_DELAY_MS, then create / resume the
 *      YT player (existing behavior — works great on 16:9).
 *   4. Single-active-preview rule still holds: starting a new hover
 *      ends the previous one (YT iframe on landscape, nothing on
 *      portrait since portrait doesn't activate anything).
 */
function startPreview(v) {
  const s = (window.Settings && Settings.state) || { autoplay: true, loop: true, mute: true };
  if (!s.autoplay) return;

  // ── PORTRAIT (9:16) ──
  // Hover autoplay is disabled for portrait videos. If a landscape card
  // was previewing, stop it (cross-orientation single-active rule). Then
  // return without touching any state for the portrait card — the CSS
  // :hover rules handle all visual feedback.
  if (isPortraitVideo(v)) {
    if (activePreviewId && activePreviewId !== v.id && activePreviewV) {
      stopPreview(activePreviewV);
    }
    return;
  }

  // ── LANDSCAPE (16:9) ──
  // If we're already previewing THIS card, do nothing (avoid double-hovers).
  if (activePreviewId === v.id) return;

  // Single-active-preview rule: if another card is currently playing,
  // stop it before we start this one. This matches Pexels / Pixabay
  // behavior and keeps audio + bandwidth sane.
  if (activePreviewId && activePreviewId !== v.id && activePreviewV) {
    stopPreview(activePreviewV);
  }
  activePreviewId = v.id;
  activePreviewV  = v;

  // Already have a YT player for this id → resume it without delay.
  if (hoverPlayers[v.id]) {
    try {
      const p = hoverPlayers[v.id];
      if (s.mute) { try { p.mute(); } catch (e) {} } else { try { p.unMute(); } catch (e) {} }
      const r = p.playVideo();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) {}
    endLoopPlayers[v.id] = !!s.loop;
    return;
  }

  // Schedule the player creation after the dwell delay. If the user leaves
  // the card before the timer fires, stopPreview() clears the timer and
  // no iframe is created.
  if (hoverTimers[v.id]) clearTimeout(hoverTimers[v.id]);
  hoverTimers[v.id] = setTimeout(() => {
    delete hoverTimers[v.id];
    createPlayer(v);
  }, HOVER_DELAY_MS);
}

function createPlayer(v) {
  const s = (window.Settings && Settings.state) || { autoplay: true, loop: true, mute: true };
  const wrap = document.getElementById('prev-' + v.id);
  if (!wrap || !wrap.isConnected) return;

  ensureYTApi();

  const build = () => {
    // Re-check after the API loaded — the user may have moved off, or
    // the grid may have re-rendered.
    const wrapNow = document.getElementById('prev-' + v.id);
    if (!wrapNow || !wrapNow.isConnected) return;

    // Append a child div for the iframe. YT.Player replaces its target
    // with an <iframe>, so the wrap keeps its `prev-` id and the iframe
    // lives inside it where the CSS expects.
    const targetId = 'yt-prev-el-' + v.id;
    if (wrapNow.querySelector('#' + targetId)) return; // already created
    const target = document.createElement('div');
    target.id = targetId;
    target.style.cssText = 'position:absolute;inset:0;';
    wrapNow.appendChild(target);

    // Required by the IFrame API for postMessage validation; without it
    // YouTube raises Error 153 ("Video player configuration error").
    const origin = window.location.protocol + '//' + window.location.host;

    let player;
    try {
      player = new YT.Player(targetId, {
        videoId: v.ytId,
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          rel: 0,
          mute: s.mute ? 1 : 0,
          playsinline: 1,
          cc_load_policy: 0,
          origin: origin,
          widget_referrer: window.location.href
        },
        events: {
          onReady: (e) => {
            try {
              if (s.mute) e.target.mute(); else e.target.unMute();
              const r = e.target.playVideo();
              if (r && typeof r.catch === 'function') r.catch(() => {});
            } catch (err) { /* player gone */ }
            // No styling hack here — the CSS rule
            //   .preview-layer iframe { position:absolute; inset:0;
            //                              width:100%; height:100%; }
            // already sizes the iframe to exactly fill the wrap. We do
            // NOT scale or translate it, so it can't overflow and push
            // any neighbouring cards around.
            //
            // DO NOT add 'active' here — wait for the first PLAYING/BUFFERING
            // state so the user only sees the swap once frames are actually
            // painting, never a black loading spinner.
            endLoopPlayers[v.id] = !!s.loop;
          },
          onStateChange: (e) => {
            // Reveal only when the video is actually playing (state 1)
            // or buffering-but-cued (state 3). Hide if YT reports an error.
            if (e.data === YT.PlayerState.PLAYING || e.data === YT.PlayerState.BUFFERING) {
              wrapNow.classList.add('active');
            }
            // YT.PlayerState.ENDED === 0. Restart once if loop is on.
            if (e.data === YT.PlayerState.ENDED && endLoopPlayers[v.id]) {
              try {
                player.seekTo(0);
                const r = player.playVideo();
                if (r && typeof r.catch === 'function') r.catch(() => {});
              } catch (err) { /* player gone, ignore */ }
            }
          },
          onError: (e) => {
            // 100 = video not found / private / removed — leave the
            // wrap hidden so the thumbnail stays visible.
            wrapNow.classList.remove('active');
            console.warn('[Preview] YouTube player error for', v.id, e && e.data);
          }
        }
      });
    } catch (err) {
      console.error('[Preview] Failed to construct YT.Player for', v.id, err);
      return;
    }

    hoverPlayers[v.id] = player;
  };

  if (ytApiReady) build();
  else pendingPlayers.push(build);
}

/**
 * Pause preview and clear the dwell timer. Player instance is kept so the
 * next hover doesn't have to re-create it.
 *
 * Always safe to call: portrait cards never have any active preview state
 * to undo, so stopPreview is a clean no-op for them — but we still clear
 * any pending dwell timer in case the user left during the wait.
 */
function stopPreview(v) {
  if (hoverTimers[v.id]) {
    clearTimeout(hoverTimers[v.id]);
    delete hoverTimers[v.id];
  }

  // If THIS card was the active landscape preview, pause its player and
  // hide the iframe wrap. For portrait cards (or unstarted timers) this
  // branch is skipped — nothing to undo.
  if (activePreviewId === v.id) {
    const wrap = document.getElementById('prev-' + v.id);
    if (wrap) wrap.classList.remove('active');
    if (hoverPlayers[v.id]) {
      try { hoverPlayers[v.id].pauseVideo(); } catch (e) {}
    }
    activePreviewId = null;
    activePreviewV  = null;
  }
}

/**
 * Cleanup hook called when a video is deleted or edited (ytId changed).
 */
function destroyPreview(id) {
  if (hoverTimers[id]) {
    clearTimeout(hoverTimers[id]);
    delete hoverTimers[id];
  }
  if (hoverPlayers[id]) {
    try { hoverPlayers[id].destroy(); } catch (e) {}
    delete hoverPlayers[id];
  }
  delete endLoopPlayers[id];
  if (activePreviewId === id) {
    activePreviewId = null;
    activePreviewV  = null;
  }
}

/**
 * Tear down every active preview. Called from UI.renderGrid() so a
 * re-render of the catalog doesn't leak detached iframes.
 */
function destroyAllPreviews() {
  Object.keys(hoverTimers).forEach(id => {
    clearTimeout(hoverTimers[id]);
    delete hoverTimers[id];
  });
  Object.keys(hoverPlayers).forEach(id => {
    try { hoverPlayers[id].destroy(); } catch (e) {}
    delete hoverPlayers[id];
  });
  Object.keys(endLoopPlayers).forEach(id => delete endLoopPlayers[id]);
  activePreviewId = null;
  activePreviewV  = null;
}

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.Preview = {
  start: startPreview,
  stop: stopPreview,
  destroy: destroyPreview,
  destroyAll: destroyAllPreviews,
  HOVER_DELAY_MS
};
