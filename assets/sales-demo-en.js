(() => {
  'use strict';

  const SHEETS = {
    practice: {
      code: 'TBOX / 01',
      topic: 'MOCK INTERVIEW · REAL-TIME TRANSCRIPTION',
      titleHtml: 'How would you mitigate a <span>Redis cache stampede?</span>',
      line1: 'Local audio capture transcribes practice prompts in real time and structures talking points grounded in your uploaded resume.',
      line2: 'Compare your spoken answer against structured engineering cues in a distraction-free Windows sidecar workspace.',
      checkLabel: 'Expand sample structured review notes',
      checkText: '1) Guard cold rebuilds with per-key mutex or singleflight; 2) Refresh hot keys asynchronously using logical TTL; 3) Combine L1 local cache with rate limiting and cite concrete systems from your own project history.'
    },
    review: {
      code: 'TBOX / 02',
      topic: 'STUDY & CODE REVIEW · STEP-BY-STEP REASONING',
      titleHtml: 'Spot edge cases and complexity gaps <span>during self-study</span>',
      line1: 'Capture a practice problem or technical diagram from your study window and break down constraints, invariants, and complexity.',
      line2: 'Walk through the solution logic step by step, then hide hints and re-solve independently to retain mastery.',
      checkLabel: 'Expand learning workflow notes',
      checkText: 'Designed for structured self-study, mock technical interviews, and post-session review. Users review every AI suggestion critically and follow applicable institutional and platform rules.'
    },
    privacy: {
      code: 'TBOX / 03',
      topic: 'ARCHITECTURE · LOCAL-FIRST PRIVACY CONTROLS',
      titleHtml: 'Keep local audio private, <span>use cloud models on demand</span>',
      line1: 'Run speech-to-text transcription locally on your Windows PC; only send explicit text or image queries to cloud inference when needed.',
      line2: 'Active-second metering freezes the moment you pause, with no recurring subscription lock-in and full local history control.',
      checkLabel: 'Expand data handling summary',
      checkText: 'Audio capture stays on-device in local transcription mode. Cloud inference requests use TLS encryption and are strictly user-initiated. See our full Privacy Policy for retention and deletion terms.'
    }
  };

  function initSheetSwitcher() {
    const sheet = document.querySelector('[data-ed-sheet-en]');
    if (!sheet) return;

    const tabs = [...sheet.querySelectorAll('[data-sheet-tab]')];
    const codeEl = sheet.querySelector('[data-sheet-code]');
    const topicEl = sheet.querySelector('[data-sheet-topic]');
    const titleEl = sheet.querySelector('[data-sheet-title]');
    const l1El = sheet.querySelector('[data-sheet-l1]');
    const l2El = sheet.querySelector('[data-sheet-l2]');
    const checkSummaryEl = sheet.querySelector('[data-sheet-check-label]');
    const checkTextEl = sheet.querySelector('[data-sheet-check-text]');
    const detailsEl = sheet.querySelector('.ed-check');

    function apply(key) {
      const data = SHEETS[key];
      if (!data) return;
      tabs.forEach(t => {
        t.setAttribute('aria-selected', t.dataset.sheetTab === key ? 'true' : 'false');
      });
      codeEl.textContent = data.code;
      topicEl.textContent = data.topic;
      titleEl.innerHTML = data.titleHtml;
      l1El.innerHTML = '<b>01</b> ' + data.line1;
      l2El.innerHTML = '<b>02</b> ' + data.line2;
      checkSummaryEl.textContent = data.checkLabel;
      checkTextEl.textContent = data.checkText;
      if (detailsEl) detailsEl.open = false;
    }

    tabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => apply(tab.dataset.sheetTab));
      tab.addEventListener('keydown', e => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const next = (idx + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
          tabs[next].focus();
          apply(tabs[next].dataset.sheetTab);
        }
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSheetSwitcher, { once: true });
  } else {
    initSheetSwitcher();
  }
})();
