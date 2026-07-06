/* ─────────────────────────────────────────────────────────────────────────────
 * auth.js
 * Admin Panel authentication gate.
 *
 * Design choices:
 *   • Credentials are NEVER stored in plaintext. Only SHA-256 hashes are
 *     embedded in this file. The plaintext username/password exist only in
 *     the developer's head (and in your password manager).
 *   • Session is in-memory only — refreshing the page locks the panel again.
 *     No localStorage flag for "is admin" because that's trivial to forge.
 *   • Two ways to summon the login modal:
 *       1. Keyboard shortcut: Ctrl + Shift + A (Cmd + Shift + A on Mac)
 *       2. URL parameter:    ?admin=1
 *     The button in the nav was removed, so this is how YOU reach it.
 *   • After successful login, `Auth.unlock()` returns true and Admin.open()
 *     is invoked. A successful login also sets window.__adminAuthed = true
 *     so admin.js can verify before performing any sensitive action.
 *
 * To rotate credentials later:
 *   1. Pick a new username + password.
 *   2. Run `node -e "console.log(require('crypto').createHash('sha256').update('YOUR_USER').digest('hex'))"`
 *      twice (once for user, once for pass).
 *   3. Replace USERNAME_HASH and PASSWORD_HASH below.
 * ──────────────────────────────────────────────────────────────────────────── */

// SHA-256 hashes (NOT plaintext). Generated offline from the credentials;
// you set these by editing this file, never by exposing the source password.
const USERNAME_HASH = 'e6128690b865eca435cc4289f8329274da9258b1f7cafe64788b68d9f568b65d';
const PASSWORD_HASH = '869b46c11c5e94e9afff0b7b2c69a8e655a02d9311bd5137fec0d2a7d1907f75';

// Session flag — set to true only after a successful hash match.
// Used by admin.js to verify the request really came from a logged-in user.
window.__adminAuthed = false;

let isLoginOpen = false;

async function sha256(text) {
  // SubtleCrypto is available in all modern browsers and in secure contexts.
  if (window.crypto && window.crypto.subtle) {
    const enc = new TextEncoder().encode(text);
    const buf = await window.crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('SubtleCrypto unavailable');
}

/**
 * Attempt to log in with the given credentials.
 * Returns true on success, false on failure (and shows a toast).
 */
async function attemptLogin(username, password) {
  if (!username || !password) return false;
  const [uHash, pHash] = await Promise.all([sha256(username), sha256(password)]);
  const ok = (uHash === USERNAME_HASH) && (pHash === PASSWORD_HASH);

  if (ok) {
    window.__adminAuthed = true;
    closeLoginModal();
    if (window.Admin) window.Admin.open();
  } else {
    if (window.UI && window.UI.showToast) {
      window.UI.showToast('❌ Wrong username or password.', 2500);
    }
    const modal = document.getElementById('loginModal');
    if (modal) {
      modal.classList.add('shake');
      setTimeout(() => modal.classList.remove('shake'), 400);
    }
    const pw = document.getElementById('login-pass');
    if (pw) pw.value = '';
  }
  return ok;
}

/**
 * Show the login modal. No-op if it's already open.
 */
function openLoginModal() {
  if (isLoginOpen) return;
  const modal = document.getElementById('loginModal');
  if (!modal) return;
  isLoginOpen = true;
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
  setTimeout(() => {
    const u = document.getElementById('login-user');
    if (u) u.focus();
  }, 50);
}

/**
 * Hide the login modal and clear inputs.
 */
function closeLoginModal() {
  const modal = document.getElementById('loginModal');
  if (!modal) return;
  isLoginOpen = false;
  modal.classList.remove('open');
  document.body.style.overflow = '';
  const u = document.getElementById('login-user');
  const p = document.getElementById('login-pass');
  if (u) u.value = '';
  if (p) p.value = '';
  // Remove the ?admin=1 from the URL so refreshing doesn't re-prompt.
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('admin')) {
      url.searchParams.delete('admin');
      window.history.replaceState({}, '', url.toString());
    }
  } catch (e) { /* ignore */ }
}

/**
 * Try to unlock. Called when the user visits ?admin=1 OR presses the
 * keyboard shortcut. If already authenticated this just opens the panel.
 */
function unlock() {
  if (window.__adminAuthed) {
    if (window.Admin) window.Admin.open();
    return;
  }
  openLoginModal();
}

/**
 * Submit handler wired in the login form's onsubmit attribute.
 */
function submitLoginForm(ev) {
  if (ev) ev.preventDefault();
  const u = document.getElementById('login-user');
  const p = document.getElementById('login-pass');
  attemptLogin(u ? u.value : '', p ? p.value : '');
}

// ─── KEYBOARD + URL ENTRY POINTS ─────────────────────────────────────────────
function bindEntryPoints() {
  // Ctrl + Shift + A (Cmd + Shift + A on Mac) opens the login.
  document.addEventListener('keydown', (e) => {
    const isCmd = e.ctrlKey || e.metaKey;
    if (isCmd && e.shiftKey && (e.key === 'A' || e.key === 'a')) {
      e.preventDefault();
      unlock();
    }
    if (e.key === 'Escape' && isLoginOpen) {
      closeLoginModal();
    }
  });

  const modal = document.getElementById('loginModal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeLoginModal();
    });
  }

  // ?admin=1 in the URL — auto-open.
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('admin') === '1') unlock();
  } catch (e) { /* ignore */ }
}

// ─── PUBLIC API ──────────────────────────────────────────────────────────────
window.Auth = {
  unlock,
  close: closeLoginModal,
  isAuthed: () => window.__adminAuthed,
  bindEntryPoints
};