/* ─────────────────────────────────────────────────────────────────────────────
 * related.js
 * "More Like This" recommendation engine for the lightbox.
 *
 * Algorithm (per spec):
 *   Same category                          → +50 points
 *   Each matching tag                      → +20 points
 *   Each matching word in title            → +10 points
 *   Each matching word in description      → +5  points
 *
 * Orientation filter (added 2026-06):
 *   Recommendations NEVER mix portrait and landscape videos. The seed's
 *   orientation is detected from v.orientation (preferred — explicit) or
 *   v.ratio (fallback). Candidates whose orientation doesn't match are
 *   dropped BEFORE scoring — they can never appear in the result list,
 *   even as a top-up. This keeps the "More Like This" grid visually
 *   consistent: every thumbnail is the same orientation, so the
 *   16:9/9:16 blurred-backdrop dance never has to happen.
 *
 *   If we can't fill `count` slots with same-orientation videos, we show
 *   fewer rather than mixing in opposite-orientation ones — the spec
 *   explicitly says "Never mix portrait and landscape videos".
 *
 * UI contract:
 *   Related.render(currentVideo, count=8)
 *     – clears the #lbRelatedGrid
 *     – plays a quick fade-out, swaps content, fades back in
 *     – calls Preview.destroyAll() first so iframes from the previous
 *       lightbox session don't leak (same pattern as UI.renderGrid)
 *
 * The cards built here are full .video-card elements — identical to the
 * homepage cards — so the existing Preview.start / Preview.stop / Lightbox.open
 * handlers attached by UI.buildCard just work. Clicking a related card
 * calls Lightbox.open(v) which fires Related.render() again → seamless
 * "swap video without closing the lightbox" loop.
 * ──────────────────────────────────────────────────────────────────────────── */

const RELATED_COUNT = 8;

/**
 * Resolve a video's orientation as the string 'landscape' or 'portrait'.
 *
 * Reads the explicit `v.orientation` field first (recommended in the
 * data — every video entry carries it). Falls back to `v.ratio` for
 * back-compat with old entries that predate the field. Defaults to
 * 'landscape' (matches the homepage default and the missing-ratio
 * fallback in UI.buildCard).
 */
function getOrientation(v) {
  if (!v) return 'landscape';
  if (v.orientation === 'portrait' || v.orientation === 'landscape') {
    return v.orientation;
  }
  const r = (v.ratio || '').toLowerCase();
  if (r === '9:16' || r === '9/16' || r.indexOf('vertical') >= 0) return 'portrait';
  if (r === '16:9' || r === '16/9' || r.indexOf('horizontal') >= 0) return 'landscape';
  return 'landscape';
}

/**
 * Tokenize a string into a Set of lowercase words for fast intersection.
 * We strip punctuation and ignore very short tokens (<3 chars) so common
 * English articles ("a", "the", "of") don't dominate the score.
 */
function tokenize(str) {
  if (!str) return new Set();
  const words = String(str).toLowerCase().match(/[a-z0-9]+/g) || [];
  const out = new Set();
  for (let i = 0; i < words.length; i++) {
    if (words[i].length >= 3) out.add(words[i]);
  }
  return out;
}

/**
 * Compute a Set of unique tags (lowercased) for a video.
 */
function tagSet(v) {
  if (!Array.isArray(v.tags)) return new Set();
  const out = new Set();
  for (let i = 0; i < v.tags.length; i++) {
    const t = String(v.tags[i] || '').trim().toLowerCase();
    if (t) out.add(t);
  }
  return out;
}

/**
 * Score one candidate against the seed video.
 */
function score(seed, cand) {
  let s = 0;

  // +50 for same category.
  if (seed.category && cand.category && seed.category === cand.category) {
    s += 50;
  }

  // +20 per matching tag.
  const seedTags = tagSet(seed);
  const candTags = tagSet(cand);
  seedTags.forEach(t => { if (candTags.has(t)) s += 20; });

  // +10 per matching title word.
  const seedTitleWords = tokenize(seed.title);
  const candTitleWords = tokenize(cand.title);
  seedTitleWords.forEach(w => { if (candTitleWords.has(w)) s += 10; });

  // +5 per matching description word.
  const seedDescWords = tokenize(seed.description || seed.desc);
  const candDescWords = tokenize(cand.description || cand.desc);
  seedDescWords.forEach(w => { if (candDescWords.has(w)) s += 5; });

  return s;
}

/**
 * Build the ranked recommendation list for a seed video.
 *
 * Returns up to `count` videos. Excludes the seed itself, filters out any
 * videos whose orientation doesn't match the seed (never mix landscape &
 * portrait in the grid), ranks by score (desc), and tops up with the
 * remaining same-orientation videos (insertion order in App.videos) so
 * we always render 8 cards when possible.
 *
 * If the catalog has fewer than `count` same-orientation videos, the
 * returned list is simply shorter — we never add opposite-orientation
 * fillers.
 */
function rank(seed, all, count) {
  const seedOrient = getOrientation(seed);
  const candidates = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === seed.id) continue;
    // Drop opposite-orientation videos BEFORE scoring — they can never
    // appear in the result list, even as a top-up (per spec).
    if (getOrientation(all[i]) !== seedOrient) continue;
    candidates.push({ v: all[i], s: score(seed, all[i]) });
  }

  // Stable sort: score desc, then original-order (insertion order in
  // App.videos) as tiebreaker so the result is deterministic.
  const order = new Map();
  for (let i = 0; i < all.length; i++) order.set(all[i].id, i);
  candidates.sort((a, b) => {
    if (b.s !== a.s) return b.s - a.s;
    return (order.get(a.v.id) || 0) - (order.get(b.v.id) || 0);
  });

  // Take all scored > 0 first (in score order), then top up with the rest
  // in catalog order to reach `count`. Both lists are already
  // same-orientation, so the grid stays visually consistent.
  const scored = candidates.filter(c => c.s > 0).map(c => c.v);
  const pool   = candidates.map(c => c.v);   // everything else, score-ordered

  // De-dup while preserving order.
  const seen = new Set();
  const out = [];
  function push(v) {
    if (!v || seen.has(v.id) || v.id === seed.id) return;
    seen.add(v.id);
    out.push(v);
  }
  scored.forEach(push);
  pool.forEach(push);

  return out.slice(0, count);
}

/**
 * Render the related grid for `seed`. Plays a quick fade so the swap
 * doesn't feel jarring when the user clicks a related card to load the
 * next video.
 */
function renderRelated(seed, count) {
  const grid = document.getElementById('lbRelatedGrid');
  const wrap = document.getElementById('lbRelated');
  if (!grid || !wrap) return;

  count = count || RELATED_COUNT;

  // Clean up any hover-iframes left behind from the previous render.
  // (Re-using the same Preview.destroyAll the homepage uses keeps
  //  memory + audio in check when the lightbox content changes.)
  if (window.Preview && Preview.destroyAll) Preview.destroyAll();

  const all = (window.App && window.App.videos) || [];
  const list = rank(seed, all, count);

  // Update the heading sub-line so the user can see WHY these were
  // chosen — same category? tags? fills — builds trust in the engine.
  const subEl = wrap.querySelector('.lb-related-sub');
  if (subEl) {
    let subText;
    if (!list.length) {
      subText = 'No other videos yet — add some via the Admin Panel';
    } else if (seed.category) {
      const sameCat = list.filter(v => v.category === seed.category).length;
      subText = sameCat === list.length
        ? `All from ${seed.category}`
        : `${sameCat} from ${seed.category} + similar matches`;
    } else {
      subText = 'Picked for you';
    }
    subEl.textContent = subText;
  }

  // Fade-out → swap → fade-in.
  grid.classList.add('lb-related-fading');

  // Use rAF so the opacity transition has a chance to play before we
  // wipe the DOM. setTimeout(0) would also work but rAF feels smoother.
  requestAnimationFrame(() => {
    setTimeout(() => {
      grid.innerHTML = '';

      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'lb-related-empty';
        empty.textContent = 'No related videos yet.';
        grid.appendChild(empty);
      } else {
        const frag = document.createDocumentFragment();
        for (let i = 0; i < list.length; i++) {
          // buildCard() is from ui.js — same factory as the homepage,
          // so hover-autoplay, click-to-open, ratio badge, etc. all
          // just work without re-implementing any of it.
          if (window.UI && UI.buildCard) {
            frag.appendChild(UI.buildCard(list[i]));
          } else {
            // Defensive fallback if ui.js hasn't loaded yet — shouldn't
            // happen because related.js is loaded after ui.js in the
            // <script> order, but be safe.
            const fallback = document.createElement('div');
            fallback.className = 'lb-related-empty';
            fallback.textContent = list[i].title;
            frag.appendChild(fallback);
          }
        }
        grid.appendChild(frag);
      }

      // Force reflow before removing the fading class so the transition
      // actually plays forward instead of snapping.
      // eslint-disable-next-line no-unused-expressions
      grid.offsetHeight;
      grid.classList.remove('lb-related-fading');
    }, 180);
  });
}

/**
 * Hide the whole related block. Called when the lightbox closes so we
 * don't waste cycles rendering for an invisible modal.
 */
function clearRelated() {
  const grid = document.getElementById('lbRelatedGrid');
  if (grid) grid.innerHTML = '';
}

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.Related = {
  render: renderRelated,
  clear: clearRelated,
  score,
  rank,
  getOrientation,
  RELATED_COUNT
};