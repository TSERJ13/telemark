/**
 * Sign-in state shared by all pages.
 *
 *   <script src="/session.js" data-roles="organizer chairman"></script>
 *
 * Adds the stored token to every request to the Telemark server, so pages can
 * use fetch() as usual, and tmSocket() for live events. data-roles lists whose
 * token the page may use, first match wins. When the server rejects the token
 * it is removed and window.onSignedOut() runs (default: go to the start page, or to the code page for a judge).
 */
(function () {
  'use strict';
  const KEYS = {
    organizer: 'telemark_scrutineer_token',
    chairman: 'chairman_token',
    judge: 'telemark_judge_token',
  };
  const roles = (document.currentScript.dataset.roles || '').split(' ').filter((r) => KEYS[r]);
  const slug = document.currentScript.dataset.public !== undefined
    ? new URLSearchParams(location.search).get('t') : null;

  // The phone app is served from the device and talks to a remote server.
  const HOME = window.Capacitor ? 'https://telemark.one' : location.origin;
  const server = () => new URL(localStorage.getItem('telemark_server_url') || HOME, location.origin);
  const role = () => (slug ? null : roles.find((r) => localStorage.getItem(KEYS[r])) || null);
  const token = () => { const r = role(); return r ? localStorage.getItem(KEYS[r]) : null; };

  function forget(r) {
    localStorage.removeItem(KEYS[r]);
    if (r === 'organizer') ['telemark_scrutineer_email', 'telemark_name'].forEach((k) => localStorage.removeItem(k));
  }

  const plainFetch = window.fetch.bind(window);
  window.fetch = async function (input, init = {}) {
    let url = typeof input === 'string' ? new URL(input, location.href) : null;
    const ours = url && url.pathname.startsWith('/api/')
      && (url.origin === location.origin || url.origin === server().origin);
    if (!ours) return plainFetch(input, init);
    if (url.origin === location.origin) url = new URL(url.pathname + url.search, server());

    const sent = token();
    const sentRole = role();
    const headers = new Headers(init.headers);
    if (sent) headers.set('x-auth-token', sent);
    if (slug) headers.set('x-tournament', slug);
    const res = await plainFetch(url.href, { ...init, headers });
    const signingIn = /\/(login|register)$/.test(url.pathname);
    if (res.status === 401 && sent && !signingIn && token() === sent) {
      forget(sentRole);
      if (window.onSignedOut) window.onSignedOut(); else location.href = roles[0] === 'organizer' ? '/' : '/judge.html';
    }
    return res;
  };

  // From the home screen of an iPad there are no tabs: a new one would lose the
  // sign-in and leave no way back, so such links open in the app itself.
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  document.addEventListener('click', (e) => {
    const a = installed && e.target.closest?.('a[target=_blank]');
    if (a && new URL(a.href).origin === location.origin) { e.preventDefault(); location.href = a.href; }
  });

  // Keep the screen on while someone works here
  let lock = null;
  async function stayAwake() {
    if (lock || document.hidden || !token() || !navigator.wakeLock) return;
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
    } catch { lock = null; } // low battery: the browser says no
  }
  document.addEventListener('visibilitychange', stayAwake);
  document.addEventListener('pointerdown', stayAwake);

  /** Live events of the open tournament. */
  window.tmSocket = function () {
    const ws = new WebSocket(server().origin.replace(/^http/, 'ws'));
    ws.addEventListener('open', () => { if (token()) ws.send(JSON.stringify({ type: 'auth', token: token() })); });
    return ws;
  };

  window.TMSession = {
    slug, role, token,
    server: () => server().origin,
    set(r, value) { localStorage.setItem(KEYS[r], value); },
    /** End the session here and on the server. */
    async signOut(r = role()) {
      if (!r) return;
      const value = localStorage.getItem(KEYS[r]);
      forget(r);
      if (!value) return;
      await plainFetch(server().origin + '/api/auth/logout', { method: 'POST', headers: { 'x-auth-token': value } }).catch(() => {});
    },
  };

  window.escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
})();
