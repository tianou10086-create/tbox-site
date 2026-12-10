/* TBOX bilingual language router & switcher (EN default for crawlers/global, auto ZH for Chinese browsers) */
(() => {
  'use strict';

  const STORAGE_KEY = 'tbox_preferred_lang';

  function getQueryLang() {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = (params.get('lang') || '').trim().toLowerCase();
      if (raw === 'en' || raw === 'en-us' || raw === 'en-gb') return 'en';
      if (raw === 'zh' || raw === 'zh-cn' || raw === 'cn') return 'zh';
    } catch (_) {}
    return null;
  }

  function getStoredLang() {
    try {
      const v = (localStorage.getItem(STORAGE_KEY) || '').trim().toLowerCase();
      return (v === 'en' || v === 'zh') ? v : null;
    } catch (_) {
      return null;
    }
  }

  function setStoredLang(lang) {
    try {
      if (lang === 'en' || lang === 'zh') localStorage.setItem(STORAGE_KEY, lang);
    } catch (_) {}
  }

  function isChineseBrowser() {
    try {
      const list = Array.isArray(navigator.languages) && navigator.languages.length
        ? navigator.languages
        : [navigator.language || ''];
      const primary = String(list[0] || '').toLowerCase();
      return primary.startsWith('zh');
    } catch (_) {
      return false;
    }
  }

  function isBot() {
    try {
      const ua = navigator.userAgent || '';
      return /bot|crawl|spider|slurp|mediapartners|facebookexternalhit|linkedinbot|twitterbot|whatsapp|preview|headless|lighthouse|curl|wget|python-requests/i.test(ua);
    } catch (_) {
      return false;
    }
  }

  const root = document.documentElement;
  const pageLang = (root.getAttribute('data-page-lang') || (root.lang || '').slice(0, 2) || 'en').toLowerCase();
  const queryLang = getQueryLang();

  if (queryLang) {
    setStoredLang(queryLang);
  }

  // Auto-route only on the root landing page (index.html / '/') for real Chinese browsers
  // Global visitors, English browsers, and verification crawlers always remain on the clean English page.
  const path = window.location.pathname || '/';
  const isRootHome = path === '/' || path.endsWith('/index.html');
  if (isRootHome && !isBot()) {
    const effectiveLang = queryLang || getStoredLang() || (isChineseBrowser() ? 'zh' : 'en');
    if (effectiveLang === 'zh' && pageLang !== 'zh') {
      const target = new URL('zh.html', window.location.href);
      target.searchParams.set('lang', 'zh');
      if (window.location.hash) target.hash = window.location.hash;
      window.location.replace(target.toString());
      return;
    }
  }

  // Bind language switch controls once DOM is ready
  function bindSwitchers() {
    document.querySelectorAll('[data-lang-switch]').forEach(el => {
      el.addEventListener('click', () => {
        const targetLang = (el.getAttribute('data-lang-switch') || '').toLowerCase();
        if (targetLang === 'en' || targetLang === 'zh') {
          setStoredLang(targetLang);
        }
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindSwitchers, { once: true });
  } else {
    bindSwitchers();
  }
})();
