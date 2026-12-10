(() => {
  'use strict';

  const SHEETS = {
    interview: {
      code: 'TBOX / 01',
      topic: '面试实时演练 · 系统回环拾音',
      titleHtml: 'Redis 缓存雪崩撞上来，<span>先盯哪三步？</span>',
      line1: '语音结束后，本地回环采集已贴着你的简历起草第一人称回答要点。',
      line2: '轻量侧边悬浮窗口保持当前任务焦点不中断（WS_EX_NOACTIVATE）。',
      checkLabel: '展开查看结构化复盘参考',
      checkText: '① 先用互斥锁或双检挡住击穿重建；② 核心热 Key 用逻辑过期异步刷新，不卡主线程；③ 前置本地缓存与限流兜底，按你简历里实际用过的组件口径输出。'
    },
    exam: {
      code: 'TBOX / 02',
      topic: '算法与题目复盘 · 结构化思路拆解',
      titleHtml: '刷题卡在边界条件时，<span>怎么快速理清思路？</span>',
      line1: '在当前学习窗口侧边直接解析题干约束、状态转移与时间复杂度。',
      line2: '先给出核心不变量与常见漏判点，支持收起提示后自行重做验证掌握度。',
      checkLabel: '展开查看学习与合规说明',
      checkText: 'TBOX 面向技术模拟面试演练、刷题复盘与个人知识整理，所有 AI 建议均需自行复核，请遵循所在机构与平台的使用规范。'
    },
    shield: {
      code: 'TBOX / 03',
      topic: '桌面端架构 · 本地优先与透明计费',
      titleHtml: '本机音频转写留本地，<span>云端推理按活跃秒计费</span>',
      line1: '原生 Windows 音频回环管线配合本地转写，减少原始语音上传并降低延迟。',
      line2: '支持快捷键 Ctrl+Shift+H 快速收起侧栏，暂停会话立即冻结计时，永不自动续费。',
      checkLabel: '展开查看数据边界与快捷键',
      checkText: '快捷键：Ctrl+Shift+H 一键显示/收起工作台。本地音频转写在本机完成，云端推理请求通过 HTTPS 加密传输并仅由用户主动发起。'
    }
  };

  function initSheetSwitcher() {
    const sheet = document.querySelector('[data-ed-sheet]');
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
