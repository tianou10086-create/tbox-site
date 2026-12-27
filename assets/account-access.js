/* TBOX lightweight account navigation & session helper.
 * Cleanly separates website UI (https://tboxapp.top/account.html) from backend auth API (https://auth.tboxapp.top).
 * Never blocks page rendering, never hides public pages, and never jumps browsers to api.tboxapp.top.
 */
(() => {
  'use strict';

  const AUTH_API = 'https://auth.tboxapp.top';
  const TOKEN_KEY = 'tbox_auth_token';
  const USER_CACHE_KEY = 'tbox_auth_user';
  const root = document.documentElement;
  const current = new URL(window.location.href);
  const isEn = (root.getAttribute('data-page-lang') || (root.lang || '').slice(0, 2) || '').toLowerCase() === 'en';

  const allowedOrigins = new Set(['https://tboxapp.top', 'https://www.tboxapp.top']);
  const isAccountPage = current.pathname === '/account.html';

  function buildAccountHref() {
    const base = isEn ? 'account.html?lang=en' : 'account.html';
    if (isAccountPage) return base;
    if (allowedOrigins.has(current.origin) && !current.username && !current.password) {
      const url = new URL(base, current.origin + '/');
      url.searchParams.set('return_to', current.origin + current.pathname);
      return url.pathname + url.search;
    }
    return base;
  }

  function getStoredToken() {
    try { return (localStorage.getItem(TOKEN_KEY) || '').trim(); } catch (_) { return ''; }
  }

  function saveSession(token, user) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      if (user) localStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
    } catch (_) {}
  }

  function clearSession() {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_CACHE_KEY);
    } catch (_) {}
  }

  function readCachedUser() {
    try {
      const raw = localStorage.getItem(USER_CACHE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      return obj && typeof obj.email === 'string' && obj.email ? obj : null;
    } catch (_) {
      return null;
    }
  }

  function applyAccountLinks(session) {
    const href = buildAccountHref();
    document.querySelectorAll('[data-account-link]').forEach((link) => {
      link.href = href;
      if (session && session.email) {
        link.textContent = session.email;
        link.title = (isEn ? 'Account · ' : '账户中心 · ') + session.email;
        link.setAttribute('aria-label', (isEn ? 'Account: ' : '账户中心：') + session.email);
      } else {
        link.textContent = isEn ? 'Sign in' : '登录';
        link.title = isEn ? 'Sign in' : '登录';
        link.setAttribute('aria-label', isEn ? 'Sign in' : '登录');
      }
    });
    document.querySelectorAll('[data-account-checkout]').forEach((link) => {
      const label = isEn
        ? (session ? 'Get started' : 'Sign in to purchase')
        : (session ? '立即购买' : '登录后购买');
      link.dataset.checkoutLabel = label;
      if (link.dataset.checkoutBusy !== 'true') link.textContent = label;
      link.setAttribute('aria-label', label);
    });
  }

  function syncDownloadLinks() {
    const cfg = window.TBOX_CONFIG || {};
    for (const [selector, cfgKey] of [
      ['[data-primary-download], [data-account-download="installer"]', 'PRIMARY_DOWNLOAD'],
      ['[data-portable-download], [data-account-download="portable"]', 'PORTABLE_URL']
    ]) {
      if (typeof cfg[cfgKey] === 'string' && cfg[cfgKey].startsWith('https://')) {
        document.querySelectorAll(selector).forEach((link) => {
          link.href = cfg[cfgKey];
        });
      }
    }
  }

  async function fetchSession() {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const token = getStoredToken();
    const headers = {};
    if (token) headers['Authorization'] = 'Bearer ' + token;
    try {
      const response = await fetch(AUTH_API + '/api/auth/session', {
        method: 'GET',
        credentials: 'include',
        mode: 'cors',
        cache: 'no-store',
        headers,
        signal: controller.signal
      });
      if (response.status === 401) {
        clearSession();
        return null;
      }
      if (!response.ok) return null;
      const data = await response.json();
      if (data && data.authenticated && typeof data.email === 'string' && data.email.trim()) {
        saveSession(token, data);
        return data;
      }
      return null;
    } catch (_) {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  window.TBOX_AUTH = {
    API: AUTH_API,
    TOKEN_KEY,
    getToken: getStoredToken,
    saveSession,
    clearSession,
    fetchSession
  };

  async function init() {
    root.removeAttribute('data-account-required');
    root.style.visibility = '';
    root.setAttribute('data-account-state', 'ready');
    syncDownloadLinks();
    applyAccountLinks(readCachedUser());
    const live = await fetchSession();
    applyAccountLinks(live);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { void init(); }, { once: true });
  } else {
    void init();
  }
})();
// TBOX decoupled auth architecture: 20261228-auth2
