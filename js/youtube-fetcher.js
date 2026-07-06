/* ─────────────────────────────────────────────────────────────────────────────
 * youtube-fetcher.js
 * Auto-fill the Admin "Add Video" form from a pasted YouTube link.
 *
 * What it does, in one sentence:
 *   Given any YouTube URL, extract the 11-char video ID, call YouTube's
 *   no-key oEmbed endpoint, and write the title / author / thumbnail /
 *   aspect-ratio / tags / category into the existing form fields.
 *
 * Why oEmbed (not the Data API v3):
 *   • No API key, no quota, no Google Cloud project — works on a static site.
 *   • Returns the fields we can confidently auto-fill (title, author, thumb).
 *   • Does NOT return description, tags, or duration — those stay manual.
 *
 * Public API (window.YTFetcher):
 *   • fetchFromLink(rawUrl)         — main entry. Toasts on every error.
 *   • extractVideoId(url)           — exported for testing / reuse.
 *   • isShortsUrl(url)              — exported for testing / reuse.
 *   • generateTagsFromTitle(title)  — exported for testing / reuse.
 *
 * Loaded after admin.js so we can call Admin.onThumbChange() to refresh
 * the thumbnail preview box when the thumbnail URL changes.
 * ──────────────────────────────────────────────────────────────────────────── */

// Match a YouTube video ID in any of the common URL shapes:
//   • https://youtu.be/PeTm94iTRWQ
//   • https://www.youtube.com/watch?v=PeTm94iTRWQ
//   • https://www.youtube.com/shorts/PeTm94iTRWQ
//   • https://www.youtube.com/embed/PeTm94iTRWQ
//   • …with or without ?si=…, &t=…, etc. trailing junk.
const YT_ID_REGEX = /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([A-Za-z0-9_-]{11})/;

// Common stop-words to strip when generating tags from a video title.
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with',
  'by', 'from', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'this',
  'that', 'these', 'those', 'it', 'its', 'as', 'but', 'if', 'so', 'not',
  'into', 'over', 'after', 'before', 'than', 'then', 'about', 'between',
  'out', 'up', 'down', 'off', 'no', 'do', 'does', 'did', 'have', 'has', 'had'
]);

const MAX_TAGS = 6;
const FETCH_TIMEOUT_MS = 10000;

function extractVideoId(url) {
  if (!url || typeof url !== 'string') return null;
  const match = url.match(YT_ID_REGEX);
  return match ? match[1] : null;
}

function isShortsUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /youtube\.com\/shorts\//i.test(url);
}

function generateTagsFromTitle(title) {
  if (!title || typeof title !== 'string') return '';
  const seen = new Set();
  const tags = [];
  const words = title.toLowerCase().split(/[^a-z0-9]+/);
  for (const w of words) {
    if (w.length < 3) continue;        // skip 1–2 letter noise ("a", "4k" is fine, "of" isn't)
    if (STOP_WORDS.has(w)) continue;
    if (/^\d+$/.test(w)) continue;     // pure numbers ("4k" passes; "2024" is dropped — too generic)
    if (seen.has(w)) continue;
    seen.add(w);
    tags.push(w);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags.join(', ');
}

function setField(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value;
}

function showToast(msg, dur) {
  if (window.UI && UI.showToast) UI.showToast(msg, dur);
  else console.log('[toast]', msg);
}

function setLoading(isLoading) {
  const btn = document.getElementById('fetchBtn');
  const input = document.getElementById('f-ytlink');
  if (!btn) return;
  if (isLoading) {
    btn.dataset.originalText = btn.textContent;
    btn.textContent = '⏳ Fetching…';
    btn.disabled = true;
    if (input) input.disabled = true;
  } else {
    btn.textContent = btn.dataset.originalText || '✨ Auto-fill';
    btn.disabled = false;
    if (input) input.disabled = false;
  }
}

async function fetchFromLink(rawUrl) {
  const url = (rawUrl || '').trim();

  if (!url) {
    showToast('⚠ Paste a YouTube link first.');
    return;
  }

  const videoId = extractVideoId(url);
  if (!videoId) {
    showToast("⚠ That doesn't look like a YouTube link.");
    return;
  }

  // 1. ID + aspect ratio (no network needed for these).
  setField('f-ytid', videoId);
  setField('f-ratio', isShortsUrl(url) ? '9:16' : '16:9');

  // 2. oEmbed for title / author / thumbnail.
  const oembedUrl =
    'https://www.youtube.com/oembed?url=' +
    encodeURIComponent('https://www.youtube.com/watch?v=' + videoId) +
    '&format=json';

  setLoading(true);

  // 10-second timeout so the button doesn't hang forever on a dead network.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(oembedUrl, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (res.status === 401 || res.status === 403 || res.status === 404) {
      showToast("⚠ YouTube didn't return data — video may be private or deleted.");
      return;
    }
    if (!res.ok) {
      showToast('⚠ YouTube returned an error. Try again in a moment.');
      return;
    }

    const data = await res.json();
    const title = (data && data.title) ? String(data.title).trim() : '';
    const author = (data && data.author_name) ? String(data.author_name).trim() : '';
    const thumb = (data && data.thumbnail_url) ? String(data.thumbnail_url).trim() : '';

    if (title) setField('f-title', title);
    if (author) setField('f-author', author);
    if (thumb) {
      setField('f-thumb', thumb);
      // Refresh the preview box — same hook the user gets when typing manually.
      if (window.Admin && Admin.onThumbChange) Admin.onThumbChange();
    }
    if (title) setField('f-tags', generateTagsFromTitle(title));
    // Check the "Nature" box in the multi-select checklist (the new control
    // replaces the old <select id="f-cat">). The form renders its checklist
    // on Admin.open(), which always runs before this fetcher is reachable
    // from the UI, so the box will exist when we call this.
    if (window.Admin && Admin.checkCategoryInForm) Admin.checkCategoryInForm('Nature');

    showToast('✅ Auto-filled from YouTube!');
  } catch (err) {
    // AbortError = our timeout fired; everything else = network failure.
    const isTimeout = err && err.name === 'AbortError';
    showToast(isTimeout
      ? '⚠ YouTube took too long to respond. Try again.'
      : "⚠ Couldn't reach YouTube. Check your connection.");
  } finally {
    setLoading(false);
  }
}

window.YTFetcher = {
  fetchFromLink,
  extractVideoId,
  isShortsUrl,
  generateTagsFromTitle
};
