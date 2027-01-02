(() => {
  'use strict';

  const API = 'https://api.tboxapp.top';
  const AUTH_API = 'https://auth.tboxapp.top';
  const DEFAULT_AFDIAN_SHOP_URL = 'https://ifdian.net/item/40dc62c006b611f2bb7c52540083324c';
  const pendingKey = 'tbox-pending-checkout-sku';
  const LIVE_STATUSES = ['pending', 'paid_awaiting_stock', 'payment_unknown', 'pending_review'];
  const REQUEST_TIMEOUT_MS = 12000;
  let modal = null;
  let pollTimer = null;
  let countdownTimer = null;
  let activeOrder = null;
  let cachedConfig = null;
  let serverCancelUnsupported = false;
  let selectedPayChannel = 'alipay';
  const recentRefreshAt = new Map();

  async function api(path, init = {}) {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const tok = (window.TBOX_AUTH && window.TBOX_AUTH.getToken()) || '';
      const response = await fetch(API + path, {
        credentials: 'include',
        mode: 'cors',
        cache: 'no-store',
        signal: ctrl.signal,
        ...init,
        headers: {
          ...(tok ? { Authorization: 'Bearer ' + tok } : {}),
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers || {})
        }
      });
      let data = null;
      try { data = await response.json(); } catch (_) {}
      if (!response.ok) {
        const error = new Error(typeof data?.detail === 'string' ? data.detail : '请求未成功，请稍后重试。');
        error.status = response.status;
        error.data = data;
        throw error;
      }
      return data;
    } catch (err) {
      if (err?.name === 'AbortError') {
        const timeoutErr = new Error('连接收银台超时，请检查网络或刷新后再试。');
        timeoutErr.status = 408;
        throw timeoutErr;
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function readSession() {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const tok = (window.TBOX_AUTH && window.TBOX_AUTH.getToken()) || '';
      const hdrs = tok ? { Authorization: 'Bearer ' + tok } : {};
      const response = await fetch(AUTH_API + '/api/auth/session', {
        credentials: 'include', mode: 'cors', cache: 'no-store', headers: hdrs, signal: ctrl.signal
      });
      if (response.status === 401) return null;
      if (!response.ok) throw new Error('暂时无法确认登录状态，请稍后重试。');
      return response.json();
    } catch (err) {
      if (err?.name === 'AbortError') throw new Error('确认登录状态超时，请刷新后重试。');
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function fetchConfig() {
    if (cachedConfig) return cachedConfig;
    try {
      const response = await fetch(API + '/account/api/config', {
        credentials: 'omit', mode: 'cors', cache: 'no-store'
      });
      if (response.ok) {
        cachedConfig = await response.json();
        return cachedConfig;
      }
    } catch (_) {}
    return null;
  }

  const SKU_FALLBACK_NAMES = {
    tbox_trial_5m_10c_v7: '5 分钟体验（¥0.10）',
    tbox_day_1h_v9: '1 小时时长包',
    tbox_day_2h_v9: '2 小时时长包',
    tbox_day_3h_v9: '3 小时时长包',
    tbox_month_6h_v9: '6 小时标准包',
    tbox_quarter_15h_v9: '15 小时主力包',
    tbox_year_36h_v9: '36 小时全年包'
  };

  function cardFor(sku) {
    return document.querySelector('.offer-card[data-sku="' + sku + '"]');
  }

  function titleFor(sku) {
    return cardFor(sku)?.querySelector('h3')?.textContent?.trim() || SKU_FALLBACK_NAMES[sku] || '所选云时长包';
  }

  function safeUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    try {
      const url = new URL(raw);
      if ((url.origin === 'https://km.iu99.top' || url.origin === API) && !url.username && !url.password) {
        return url.href;
      }
    } catch (_) {}
    return '';
  }

  function makeQrDataUrl(text) {
    if (!text || !window.TBOX_QR || typeof window.TBOX_QR.toDataURL !== 'function') return '';
    try {
      return window.TBOX_QR.toDataURL(text, 260);
    } catch (_) {
      return '';
    }
  }

  function canCancelUnclaimedOrder(order) {
    if (!order) return false;
    if (['paid', 'cancelled', 'pending_review', 'paid_awaiting_stock'].includes(order.status)) return false;
    if (order.receipt_claim_status === 'pending' || order.receipt_claim_status === 'confirmed') return false;
    return true;
  }

  function remainingSeconds(order) {
    if (!order?.payment_expires_at) return null;
    const end = Date.parse(order.payment_expires_at);
    if (!Number.isFinite(end)) return null;
    return Math.max(0, Math.floor((end - Date.now()) / 1000));
  }

  function isOrderWindowEnded(order) {
    if (!order) return false;
    if (order.status === 'expired') return true;
    if (order.status === 'pending' && order.payment_expires_at) {
      const left = remainingSeconds(order);
      return left !== null && left <= 0;
    }
    return false;
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  }

  function stopPolling() {
    if (pollTimer) window.clearInterval(pollTimer);
    pollTimer = null;
  }

  function stopCountdown() {
    if (countdownTimer) window.clearInterval(countdownTimer);
    countdownTimer = null;
  }

  function stopTimers() {
    stopPolling();
    stopCountdown();
  }

  function ensureModal() {
    if (modal) return modal;
    modal = document.createElement('dialog');
    modal.className = 'checkout-dialog';
    modal.setAttribute('aria-labelledby', 'checkout-dialog-title');
    modal.innerHTML = `
      <form method="dialog" class="checkout-dialog__shell">
        <button class="checkout-dialog__close" value="cancel" aria-label="关闭购买窗口">×</button>
        <div class="checkout-dialog__body">
          <span class="checkout-dialog__eyebrow">TBOX 官方扫码收银台</span>
          <h2 id="checkout-dialog-title"></h2>
          <div class="checkout-dialog__content" data-checkout-content></div>
          <p class="checkout-dialog__status" data-checkout-status role="status" aria-live="polite"></p>
        </div>
      </form>`;
    (document.querySelector('.pass-preview') || document.body).append(modal);
    modal.addEventListener('close', () => {
      stopTimers();
      activeOrder = null;
    });
    return modal;
  }

  function openModal(sku, statusText = '正在核对账户与订单状态…') {
    stopTimers();
    const view = ensureModal();
    view.querySelector('#checkout-dialog-title').textContent = '购买 ' + titleFor(sku);
    view.querySelector('[data-checkout-content]').replaceChildren();
    view.querySelector('[data-checkout-status]').textContent = statusText;
    if (!view.open) {
      if (typeof view.showModal === 'function') view.showModal();
      else view.setAttribute('open', '');
    }
    return view;
  }

  function setModalAlert(content, statusEl, message) {
    if (!message) return;
    if (statusEl) statusEl.textContent = message;
    if (!content) return;
    let alert = content.querySelector('.checkout-dialog__notice');
    if (!alert) {
      alert = document.createElement('p');
      alert.className = 'checkout-dialog__notice';
      content.prepend(alert);
    }
    alert.textContent = message;
  }

  function money(cents) {
    return '¥' + (Number(cents || 0) / 100).toFixed(2);
  }

  function clearSkuSessionKey(sku) {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith('tbox-purchase-') && k.endsWith('-' + sku)) {
          sessionStorage.removeItem(k);
          sessionStorage.removeItem(k + ':order');
        }
      }
    } catch (_) {}
  }

  function clearAccountSessionKeys(accountId) {
    if (!accountId) return;
    try {
      const prefix = 'tbox-purchase-' + accountId + '-';
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(prefix)) sessionStorage.removeItem(k);
      }
    } catch (_) {}
  }

  function requestId(accountId, sku) {
    const key = 'tbox-purchase-' + accountId + '-' + sku;
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem(key, id);
    }
    return id;
  }

  async function tryRefreshOrder(orderId, respectCooldown = true) {
    if (!orderId) return null;
    const nowMs = Date.now();
    const lastMs = recentRefreshAt.get(orderId) || 0;
    if (respectCooldown && nowMs - lastMs < 5200) {
      return { _skippedCooldown: true };
    }
    try {
      recentRefreshAt.set(orderId, nowMs);
      return await api('/account/api/orders/' + encodeURIComponent(orderId) + '/refresh', {
        method: 'POST',
        body: '{}'
      });
    } catch (err) {
      return { _refreshError: err };
    }
  }

  async function tryCancelOrder(orderId, reason, forceProbe = false) {
    if (!orderId) return { cancelled: false, unsupported: true };
    if (serverCancelUnsupported && !forceProbe) {
      return { cancelled: false, unsupported: true };
    }
    try {
      const updated = await api('/account/api/orders/' + encodeURIComponent(orderId) + '/cancel', {
        method: 'POST',
        body: JSON.stringify({ confirmed_unpaid: true, reason: reason || 'customer_recreate' })
      });
      serverCancelUnsupported = false;
      return { cancelled: updated?.status === 'cancelled', order: updated };
    } catch (err) {
      if (err.status === 404 || err.status === 405) {
        serverCancelUnsupported = true;
        return { cancelled: false, unsupported: true, error: err };
      }
      return { cancelled: false, unsupported: false, error: err };
    }
  }

  async function createFreshOrder(accountId, sku, forceNewKey = true) {
    if (forceNewKey) clearSkuSessionKey(sku);
    const key = 'tbox-purchase-' + accountId + '-' + sku;
    const order = await api('/account/api/orders', {
      method: 'POST',
      body: JSON.stringify({ sku, request_id: requestId(accountId, sku) })
    });
    if (order?.id) sessionStorage.setItem(key + ':order', order.id);
    return order;
  }

  function openQrZoom(imgSrc, labelText) {
    const zoom = document.createElement('dialog');
    zoom.className = 'checkout-dialog checkout-dialog--zoom';
    const wrap = document.createElement('div');
    wrap.className = 'checkout-dialog__body';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'checkout-dialog__refresh';
    closeBtn.textContent = '关闭放大预览';
    closeBtn.addEventListener('click', () => zoom.close());
    const pic = document.createElement('img');
    pic.src = imgSrc;
    pic.alt = labelText || '高清收款码预览';
    pic.style.maxWidth = 'min(420px, 86vw)';
    pic.style.height = 'auto';
    pic.style.borderRadius = '12px';
    wrap.append(pic, closeBtn);
    zoom.append(wrap);
    zoom.addEventListener('close', () => zoom.remove());
    document.body.append(zoom);
    if (typeof zoom.showModal === 'function') zoom.showModal();
  }

  function appendQrBlock(content, order, cashier, allowQr, onChannelChange) {
    const wxB64 = order.wechat_qrcode_base64 || order.qrcode_base64 || '';
    const wxMime = order.wechat_image_mime || order.image_mime || 'image/png';
    const aliB64 = order.alipay_qrcode_base64 || '';
    const aliMime = order.alipay_image_mime || 'image/jpeg';
    const hasWx = Boolean(wxB64 && ['image/png', 'image/jpeg'].includes(wxMime));
    const hasAlipay = Boolean(aliB64 && ['image/png', 'image/jpeg'].includes(aliMime));
    const isOperatingFree = order.payment_channel === 'free_receipt' && (hasAlipay || hasWx);

    if (allowQr && isOperatingFree) {
      if (hasAlipay && hasWx) {
        const tabs = document.createElement('div');
        tabs.className = 'checkout-dialog__paytabs';
        tabs.setAttribute('role', 'tablist');

        const aliTab = document.createElement('button');
        aliTab.type = 'button';
        aliTab.className = 'checkout-dialog__paytab checkout-dialog__paytab--alipay';
        aliTab.textContent = '支付宝（支持花呗 · 推荐）';

        const wxTab = document.createElement('button');
        wxTab.type = 'button';
        wxTab.className = 'checkout-dialog__paytab checkout-dialog__paytab--wechat';
        wxTab.textContent = '微信经营码';

        tabs.append(aliTab, wxTab);
        content.append(tabs);

        const image = document.createElement('img');
        image.className = 'checkout-dialog__qr checkout-dialog__qr--operating';
        image.title = '点击可放大查看收款码';
        content.append(image);

        const applyChannel = (ch) => {
          selectedPayChannel = ch;
          const isAli = ch === 'alipay';
          wxTab.classList.toggle('is-active', !isAli);
          aliTab.classList.toggle('is-active', isAli);
          wxTab.setAttribute('aria-selected', String(!isAli));
          aliTab.setAttribute('aria-selected', String(isAli));
          image.src = isAli
            ? ('data:' + aliMime + ';base64,' + aliB64)
            : ('data:' + wxMime + ';base64,' + wxB64);
          image.alt = isAli ? '支付宝官方经营收款码（提示盒·经营）' : '微信支付官方经营收款码';
          if (typeof onChannelChange === 'function') onChannelChange(ch);
        };

        wxTab.addEventListener('click', () => applyChannel('wechat'));
        aliTab.addEventListener('click', () => applyChannel('alipay'));
        image.addEventListener('click', () => openQrZoom(image.src, image.alt));
        applyChannel(selectedPayChannel === 'wechat' ? 'wechat' : 'alipay');
        return true;
      }

      const useAli = hasAlipay;
      selectedPayChannel = useAli ? 'alipay' : 'wechat';
      const image = document.createElement('img');
      image.className = 'checkout-dialog__qr checkout-dialog__qr--operating';
      image.alt = useAli ? '支付宝官方经营收款码（提示盒·经营）' : '微信支付经营收款码';
      image.title = '点击可放大查看收款码';
      image.src = useAli
        ? ('data:' + aliMime + ';base64,' + aliB64)
        : ('data:' + wxMime + ';base64,' + wxB64);
      image.addEventListener('click', () => openQrZoom(image.src, image.alt));
      content.append(image);
      if (typeof onChannelChange === 'function') onChannelChange(selectedPayChannel);
      return true;
    }

    if (allowQr && wxB64 && ['image/png', 'image/jpeg'].includes(wxMime)) {
      const image = document.createElement('img');
      image.className = 'checkout-dialog__qr';
      image.alt = '本订单付款二维码';
      image.src = 'data:' + wxMime + ';base64,' + wxB64;
      content.append(image);
      return true;
    }
    if (allowQr && order.qr_url) {
      const generated = makeQrDataUrl(order.qr_url);
      if (generated) {
        const image = document.createElement('img');
        image.className = 'checkout-dialog__qr';
        image.alt = order.payment_channel === 'alipay_f2f' ? '支付宝官方当面付动态收款码' : '官方动态支付二维码';
        image.title = '点击可放大查看收款码';
        image.src = generated;
        image.addEventListener('click', () => openQrZoom(image.src, image.alt));
        content.append(image);
        return true;
      }
    }
    if (allowQr && cashier) {
      const generated = makeQrDataUrl(cashier);
      if (generated) {
        const image = document.createElement('img');
        image.className = 'checkout-dialog__qr';
        image.alt = '手机扫码打开收银台完成微信或支付宝付款';
        image.src = generated;
        content.append(image);
        return true;
      }
    }
    return false;
  }

  function appendCashierExtras(content, cashier) {
    if (!cashier) return;
    const row = document.createElement('div');
    row.className = 'checkout-dialog__subactions';

    const link = document.createElement('a');
    link.className = 'checkout-dialog__subbtn';
    link.href = cashier;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = '直接打开网页收银台';

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'checkout-dialog__subbtn';
    copy.textContent = '复制付款链接';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(cashier);
        copy.textContent = '已复制链接';
      } catch (_) {
        if (content.querySelector('input[data-cashier-copy]')) return;
        const field = document.createElement('input');
        field.readOnly = true;
        field.dataset.cashierCopy = '1';
        field.value = cashier;
        field.setAttribute('aria-label', '本单付款链接，可长按复制');
        content.append(field);
        field.focus();
        field.select();
        copy.textContent = '请复制下方链接';
      }
    });

    row.append(link, copy);
    content.append(row);
  }

  function appendReceiptClaimForm(content, sku, order, statusEl, extra = {}) {
    const form = document.createElement('div');
    form.className = 'checkout-dialog__claim';
    const input = document.createElement('input');
    input.type = 'text';
    input.dataset.claimInput = '1';
    input.placeholder = selectedPayChannel === 'alipay'
      ? '付款后粘贴支付宝账单 28 位订单号提交核验'
      : '付款后粘贴微信账单 28 位交易单号提交核验';
    input.maxLength = 200;

    const btnRow = document.createElement('div');
    btnRow.className = 'checkout-dialog__subactions';
    btnRow.style.width = '100%';

    const pasteBtn = document.createElement('button');
    pasteBtn.type = 'button';
    pasteBtn.className = 'checkout-dialog__subbtn';
    pasteBtn.textContent = '一键粘贴单号';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'checkout-dialog__refresh';
    btn.style.flex = '1';
    const submitted = order.receipt_claim_status === 'pending' || order.status === 'pending_review';
    btn.textContent = submitted ? '单号已提交 · 正在核验' : '已付款 · 提交单号立即开通';
    input.disabled = submitted;
    btn.disabled = submitted;
    pasteBtn.disabled = submitted;

    const doSubmit = async () => {
      const ref = input.value.trim();
      if (ref.length < 4) {
        statusEl.textContent = '请在手机支付宝账单详情点「复制订单号」，粘贴完整 28 位订单号提交即可。';
        return;
      }
      btn.disabled = true;
      pasteBtn.disabled = true;
      try {
        const updated = await api('/account/api/orders/' + encodeURIComponent(order.id) + '/receipt-claim', {
          method: 'POST',
          body: JSON.stringify({ transaction_reference: ref })
        });
        renderOrder(sku, updated, extra);
        if (updated.status !== 'paid') {
          startPolling(sku, updated, extra);
        }
      } catch (err) {
        statusEl.textContent = err.message;
        btn.disabled = false;
        pasteBtn.disabled = false;
      }
    };

    pasteBtn.addEventListener('click', async () => {
      try {
        const clip = (await navigator.clipboard.readText()).trim();
        if (clip) {
          input.value = clip;
          if (/^\d{28,32}$/.test(clip.replace(/[\s-]/g, ''))) {
            await doSubmit();
            return;
          }
        }
      } catch (_) {
        input.focus();
      }
    });

    btn.addEventListener('click', doSubmit);
    btnRow.append(pasteBtn, btn);
    form.append(input, btnRow);
    content.append(form);
    return input;
  }

  function startCountdown(order, timerEl, onWindowEnd) {
    stopCountdown();
    const initial = remainingSeconds(order);
    if (initial === null) return;
    let fired = false;
    const update = () => {
      const left = remainingSeconds(order);
      if (left === null) return;
      if (left <= 0) {
        timerEl.textContent = '已满 5 分钟（00:00），正在刷新订单状态…';
        stopCountdown();
        if (!fired && typeof onWindowEnd === 'function') {
          fired = true;
          void onWindowEnd();
        }
        return;
      }
      timerEl.textContent = '5 分钟有效 · 剩余 ' + formatDuration(left);
    };
    update();
    countdownTimer = window.setInterval(update, 1000);
  }

  async function abandonAndRecreate(targetSku, accountId, stuckOrder, statusEl, contentEl) {
    setModalAlert(contentEl, statusEl, '正在核对原订单状态…');
    const refreshed = await tryRefreshOrder(stuckOrder.id, true);
    const current = refreshed && !refreshed._refreshError && !refreshed._skippedCooldown ? refreshed : stuckOrder;
    if (current.status === 'paid') {
      renderOrder(current.sku || targetSku, current, { customNotice: '刚才那笔原订单实际已完成付款，已为你加载到账详情：' });
      return true;
    }

    if (current.status !== 'cancelled') {
      setModalAlert(contentEl, statusEl, '确认未付款，正在关闭原单并切换新收款码…');
      const cancelRes = await tryCancelOrder(
        current.id,
        targetSku !== current.sku ? 'switch_sku' : 'recreate_expired',
        true
      );
      if (cancelRes.order?.status === 'paid') {
        renderOrder(current.sku || targetSku, cancelRes.order, { customNotice: '检测到原单已付款到账，未重复创建新单：' });
        return true;
      }
      if (!cancelRes.cancelled) {
        if (cancelRes.unsupported) {
          const left = remainingSeconds(current);
          const tip = left !== null && left > 0
            ? '当前后台暂未启用提前关单接口，请先完成当前订单或等待 5 分钟倒计时结束。'
            : '原单已满 5 分钟，请等待服务端升级生效后重试。';
          setModalAlert(contentEl, statusEl, tip);
        } else {
          setModalAlert(contentEl, statusEl, cancelRes.error?.message || '原订单关闭前核验暂未成功，请点下方刷新状态。');
        }
        return false;
      }
    }

    clearAccountSessionKeys(accountId);
    const freshOrder = await createFreshOrder(accountId, targetSku, true);
    renderOrder(targetSku, freshOrder, { accountId, targetSku, customNotice: '已关闭未付款旧单，已为你切换至「' + titleFor(targetSku) + '」：' });
    startPolling(targetSku, freshOrder, { accountId, targetSku });
    return true;
  }

  function renderOrder(sku, order, options = {}) {
    const resolvedSku = order.sku || sku;
    const targetSku = options.targetSku || resolvedSku;
    const accountId = options.accountId || '';
    const customNotice = options.customNotice || '';

    const view = openModal(resolvedSku);
    const titleEl = view.querySelector('#checkout-dialog-title');
    const content = view.querySelector('[data-checkout-content]');
    const statusEl = view.querySelector('[data-checkout-status]');
    content.replaceChildren();
    activeOrder = order;

    const windowEnded = isOrderWindowEnded(order);
    const effectiveStatus = (order.status === 'pending' && windowEnded) ? 'expired' : order.status;
    titleEl.textContent = '购买 ' + titleFor(resolvedSku);

    if (customNotice) {
      setModalAlert(content, statusEl, customNotice);
    }

    const payCents = Number(order.payable_cents || order.amount_cents || 0);
    const amount = document.createElement('p');
    amount.className = 'checkout-dialog__amount';
    amount.textContent = money(payCents);
    content.append(amount);

    if (order.status === 'pending' && payCents !== Number(order.amount_cents || 0)) {
      const floatNote = document.createElement('p');
      floatNote.className = 'checkout-dialog__notice';
      floatNote.textContent = '唯一核账提示：当前多人同时下单，本单请严格按实付金额 ' + money(payCents) + ' 输入付款（勿整数凑整，以便系统数秒内自动识别发卡）。';
      content.append(floatNote);
    }

    if (order.id) {
      const oid = document.createElement('p');
      oid.className = 'checkout-dialog__orderid';
      oid.textContent = '订单号：' + order.id;
      content.append(oid);
    }

    const cashier = order.native_qr ? null : safeUrl(order.cashier_url);
    const isFreeReceipt = order.payment_channel === 'free_receipt';

    if (effectiveStatus === 'pending') {
      if (order.payment_expires_at) {
        const timerBadge = document.createElement('p');
        timerBadge.className = 'checkout-dialog__timer';
        content.append(timerBadge);
        startCountdown(order, timerBadge, async () => {
          const updated = await tryRefreshOrder(order.id, false);
          const current = updated && !updated._refreshError ? updated : { ...order, status: 'expired' };
          if (current.status === 'paid') {
            renderOrder(resolvedSku, current, { ...options, targetSku, accountId });
            return;
          }
          if (!isFreeReceipt) {
            const acct = accountId || (await readSession().catch(() => null))?.account_id;
            if (acct) {
              try {
                const switched = await abandonAndRecreate(targetSku, acct, current, statusEl, content);
                if (switched) return;
              } catch (_) {}
            }
          }
          renderOrder(resolvedSku, current.status === 'cancelled' ? current : { ...current, status: 'expired' }, { ...options, targetSku, accountId });
        });
      }

      const hint = document.createElement('p');
      hint.className = 'checkout-dialog__hint';
      let claimInputEl = null;

      const updateChannelHint = (ch) => {
        if (isFreeReceipt) {
          hint.textContent = ch === 'alipay'
            ? '1. 支付宝扫码（支持花呗/信用卡/分期）严格按实付金额 ' + money(payCents) + ' 付款（商户：提示盒·经营） → 2. 粘贴支付宝账单 28 位订单号提交，监听在线时数秒内自动到账，离线时站长核对后立即开通（免配 API Key）。'
            : '1. 微信扫码严格按实付金额 ' + money(payCents) + ' 付款 → 2. 粘贴微信账单 28 位交易单号提交核验（免配 API Key）。';
          if (claimInputEl) {
            claimInputEl.placeholder = ch === 'alipay'
              ? '付款后粘贴支付宝账单 28 位订单号提交核验'
              : '付款后粘贴微信账单 28 位交易单号提交核验';
          }
        }
      };

      const hasQr = appendQrBlock(content, order, cashier, true, updateChannelHint);
      if (hasQr) {
        if (!isFreeReceipt) {
          hint.textContent = order.payment_channel === 'alipay_f2f'
            ? '支付宝官方纯云端通道：扫一扫上方动态二维码直接付款 ' + money(payCents) + '（无需手填金额，付完 1~3 秒全自动充入云时长，免配 API Key）。'
            : order.payment_channel === 'ltzf'
            ? '官方直清纯云端通道：扫一扫上方动态二维码直接付款 ' + money(payCents) + '（无需手填金额，付完 1~3 秒全自动充入云时长，免配 API Key）。'
            : order.native_qr
            ? '打开手机扫一扫识别上方原生收款码，付款 ' + money(payCents) + ' 即可自动开通。'
            : order.qrcode_base64
            ? '请扫一扫上方二维码完成支付，金额以 ' + money(payCents) + ' 为准。'
            : '用手机扫一扫上方二维码即可支付。';
        }
        content.append(hint);
      }
      if (cashier) appendCashierExtras(content, cashier);
      if (isFreeReceipt) {
        const afdianUrl = (cachedConfig && cachedConfig.afdian_shop_url) || DEFAULT_AFDIAN_SHOP_URL;
        const afdianBtn = document.createElement('a');
        afdianBtn.className = 'checkout-dialog__afdian';
        afdianBtn.href = afdianUrl;
        afdianBtn.target = '_blank';
        afdianBtn.rel = 'noopener';
        afdianBtn.textContent = '支持微信 / 支付宝 · 1 秒纯云端全自动直充（爱发电）↗';
        content.append(afdianBtn);
        claimInputEl = appendReceiptClaimForm(content, resolvedSku, order, statusEl, options);
      }

      if (accountId && targetSku && resolvedSku !== targetSku && canCancelUnclaimedOrder(order)) {
        const switchBtn = document.createElement('button');
        switchBtn.type = 'button';
        switchBtn.className = 'checkout-dialog__abandon';
        const switchLabel = '尚未扫码付款 · 放弃原单改买「' + titleFor(targetSku) + '」';
        switchBtn.textContent = switchLabel;
        switchBtn.addEventListener('click', async () => {
          switchBtn.disabled = true;
          switchBtn.textContent = '正在切换套餐…';
          try {
            await abandonAndRecreate(targetSku, accountId, order, statusEl, content);
          } catch (err) {
            setModalAlert(content, statusEl, err.message || '切换失败，请稍后重试。');
          } finally {
            if (switchBtn.isConnected) {
              switchBtn.disabled = false;
              switchBtn.textContent = switchLabel;
            }
          }
        });
        content.append(switchBtn);
      }

      statusEl.textContent = hasQr
        ? '零手续费官方经营码有效 · 付款后每 4 秒自动查账（点击二维码可放大）。'
        : '订单已创建，收银台地址正在返回中，请点下方「刷新订单状态」。';
    } else if (effectiveStatus === 'pending_review') {
      const waitMsg = document.createElement('p');
      waitMsg.className = 'checkout-dialog__hint';
      waitMsg.textContent = '已登记你的付款单号并即时推送站长核验（每 4 秒自动刷新，到账后时长自动充入账户，请勿重复扫码）。如超过 2 分钟未到账，请凭订单号联系 2140907328@qq.com 极速核对。';
      content.append(waitMsg);
      appendReceiptClaimForm(content, resolvedSku, order, statusEl, options);
      statusEl.textContent = '核对到账中（单号 ' + order.id + '），确认后将自动充入云时长余额…';
    } else if (effectiveStatus === 'expired') {
      stopPolling();
      clearSkuSessionKey(resolvedSku);
      const warn = document.createElement('p');
      warn.className = 'checkout-dialog__hint';
      warn.textContent = isFreeReceipt
        ? '该收款窗口已满 5 分钟。若尚未扫码付款，可延长本单窗口或改买新套餐；若刚才已付款，请直接填写下方账单单号核验。'
        : '这笔原订单已超过 5 分钟有效窗口。若确认未扣款，点下方关闭旧单并生成新二维码；若刚付过款，先点「我已付款 · 立即核对到账」。';
      content.append(warn);

      if (isFreeReceipt) {
        if (targetSku && targetSku !== resolvedSku && canCancelUnclaimedOrder(order)) {
          const switchExpiredBtn = document.createElement('button');
          switchExpiredBtn.type = 'button';
          switchExpiredBtn.className = 'button checkout-dialog__link';
          const swLabel = '尚未付款 · 关闭旧单并购买「' + titleFor(targetSku) + '」';
          switchExpiredBtn.textContent = swLabel;
          switchExpiredBtn.addEventListener('click', async () => {
            switchExpiredBtn.disabled = true;
            try {
              const acct = accountId || (await readSession())?.account_id;
              if (!acct) throw new Error('登录状态已过期，请先重新登录。');
              await abandonAndRecreate(targetSku, acct, order, statusEl, content);
            } catch (err) {
              statusEl.textContent = err.message;
              switchExpiredBtn.disabled = false;
            }
          });
          content.append(switchExpiredBtn);
        }
        const resumeBtn = document.createElement('button');
        resumeBtn.type = 'button';
        resumeBtn.className = 'button checkout-dialog__link';
        resumeBtn.textContent = '我尚未付款 · 重新展示收款码';
        resumeBtn.addEventListener('click', async () => {
          resumeBtn.disabled = true;
          resumeBtn.textContent = '正在恢复收款窗口…';
          try {
            const updated = await api('/account/api/orders/' + encodeURIComponent(order.id) + '/resume-payment', {
              method: 'POST',
              body: JSON.stringify({ confirmed_unpaid: true })
            });
            renderOrder(resolvedSku, updated, options);
            startPolling(resolvedSku, updated, options);
          } catch (err) {
            statusEl.textContent = err.message;
          } finally {
            if (resumeBtn.isConnected) {
              resumeBtn.disabled = false;
              resumeBtn.textContent = '我尚未付款 · 重新展示收款码';
            }
          }
        });
        content.append(resumeBtn);
        appendReceiptClaimForm(content, resolvedSku, order, statusEl, options);
      } else {
        const recreateBtn = document.createElement('button');
        recreateBtn.type = 'button';
        recreateBtn.className = 'button checkout-dialog__link';
        const recreateLabel = '重试：关闭过期旧单并出「' + titleFor(targetSku) + '」新二维码';
        recreateBtn.textContent = recreateLabel;
        recreateBtn.addEventListener('click', async () => {
          recreateBtn.disabled = true;
          recreateBtn.textContent = '正在核验旧单并尝试出新码…';
          try {
            const acct = accountId || (await readSession())?.account_id;
            if (!acct) throw new Error('登录状态已过期，请先重新登录。');
            await abandonAndRecreate(targetSku, acct, order, statusEl, content);
          } catch (err) {
            setModalAlert(content, statusEl, err.message || '重新建单未成功，请先点击下方核对到账状态。');
          } finally {
            if (recreateBtn.isConnected) {
              recreateBtn.disabled = false;
              recreateBtn.textContent = recreateLabel;
            }
          }
        });
        content.append(recreateBtn);
      }
      if (!customNotice) {
        statusEl.textContent = '如已扫码扣款请勿重复支付，提交账单单号即可核验发卡。';
      }
    } else if (effectiveStatus === 'payment_unknown') {
      const hint = document.createElement('p');
      hint.className = 'checkout-dialog__hint';
      hint.textContent = '正在核对订单状态。如果你刚才已完成付款，请勿重复扫码，等待几秒或点「我已付款 · 立即核对到账」。';
      content.append(hint);

      if (order.qrcode_base64 || cashier) {
        const fold = document.createElement('details');
        fold.className = 'checkout-dialog__fold';
        const sum = document.createElement('summary');
        sum.textContent = '刚才没来得及付款？展开确认未扣款后继续扫码';
        fold.append(sum);
        const warn = document.createElement('p');
        warn.className = 'checkout-dialog__hint';
        warn.textContent = '警告：若手机端显示已扣款千万不要再扫！先刷新核对，未扣款才可继续支付。';
        fold.append(warn);
        appendQrBlock(fold, order, cashier, true);
        if (cashier) appendCashierExtras(fold, cashier);
        content.append(fold);
      }
      statusEl.textContent = '支付结果确认中（单号 ' + order.id + '），正在自动查账…';
    } else if (effectiveStatus === 'paid_awaiting_stock') {
      titleEl.textContent = titleFor(resolvedSku) + ' · 已收到付款';
      statusEl.textContent = '已确认收到你的付款，时长正在发放队列中；稍后点刷新或进入账户中心即可看到余额。';
      stopTimers();
    } else if (effectiveStatus === 'paid') {
      clearSkuSessionKey(resolvedSku);
      titleEl.textContent = titleFor(resolvedSku) + ' · 已到账';
      statusEl.textContent = '付款已核验到账！云时长已自动充入你的账户，现在打开电脑端 TBOX 登录同一账号即可直接开始计时使用（无需配置 API Key）。';
      if (order.authorization_code) {
        const codeBox = document.createElement('input');
        codeBox.readOnly = true;
        codeBox.value = order.authorization_code;
        codeBox.setAttribute('aria-label', '授权码');
        content.append(codeBox);
      }
      stopTimers();
    } else if (effectiveStatus === 'cancelled') {
      clearSkuSessionKey(resolvedSku);
      titleEl.textContent = '原订单已关闭';
      statusEl.textContent = '该未付款原订单已安全关闭（未扣款），可直接点击下方按钮重新生成收款码。';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'button checkout-dialog__link';
      const retryLabel = '购买「' + titleFor(targetSku) + '」生成新收款码';
      retryBtn.textContent = retryLabel;
      retryBtn.addEventListener('click', async () => {
        retryBtn.disabled = true;
        retryBtn.textContent = '正在创建新订单…';
        try {
          const acct = accountId || (await readSession())?.account_id;
          if (!acct) throw new Error('登录状态已过期，请先重新登录。');
          const fresh = await createFreshOrder(acct, targetSku, true);
          renderOrder(targetSku, fresh, { accountId: acct, targetSku });
          startPolling(targetSku, fresh, { accountId: acct, targetSku });
        } catch (err) {
          setModalAlert(content, statusEl, err.message || '重新建单未成功。');
        } finally {
          if (retryBtn.isConnected) {
            retryBtn.disabled = false;
            retryBtn.textContent = retryLabel;
          }
        }
      });
      content.append(retryBtn);
      stopTimers();
    } else {
      statusEl.textContent = '订单当前状态：' + effectiveStatus + '，请点击刷新核对或去账户中心管理。';
    }

    if (!['paid', 'cancelled'].includes(effectiveStatus)) {
      const refresh = document.createElement('button');
      refresh.type = 'button';
      refresh.className = 'checkout-dialog__refresh';
      refresh.textContent = effectiveStatus === 'pending'
        ? '刷新订单状态'
        : '我已付款 · 立即核对到账';
      refresh.addEventListener('click', async () => {
        refresh.disabled = true;
        try {
          const updated = await api('/account/api/orders/' + encodeURIComponent(order.id) + '/refresh', { method: 'POST', body: '{}' });
          recentRefreshAt.set(order.id, Date.now());
          renderOrder(resolvedSku, updated, options);
          if (['pending', 'pending_review', 'payment_unknown', 'paid_awaiting_stock'].includes(updated.status) && !isOrderWindowEnded(updated)) {
            startPolling(resolvedSku, updated, options);
          }
        } catch (error) {
          statusEl.textContent = error.message;
        } finally {
          if (refresh.isConnected) refresh.disabled = false;
        }
      });
      content.append(refresh);
    }

    const account = document.createElement('a');
    account.className = effectiveStatus === 'paid' ? 'button checkout-dialog__link' : 'checkout-dialog__account';
    account.href = 'account.html';
    account.textContent = effectiveStatus === 'paid' ? '去账户中心查看云时长余额' : '去账户中心管理全部订单';
    content.append(account);
  }

  function startPolling(sku, order, options = {}) {
    stopPolling();
    if (!['pending', 'pending_review', 'payment_unknown', 'paid_awaiting_stock'].includes(order.status)) return;
    if (order.status === 'pending' && isOrderWindowEnded(order)) return;
    let attempts = 0;
    const maxAttempts = order.status === 'pending_review' ? 90 : (order.status === 'pending' ? 75 : 15);
    pollTimer = window.setInterval(async () => {
      if (!modal?.open || !activeOrder || activeOrder.id !== order.id || attempts >= maxAttempts) {
        stopPolling();
        return;
      }
      attempts += 1;
      try {
        const updated = await api('/account/api/orders/' + encodeURIComponent(order.id) + '/refresh', { method: 'POST', body: '{}' });
        recentRefreshAt.set(order.id, Date.now());
        if (updated.status !== activeOrder?.status || updated.qrcode_base64 !== activeOrder?.qrcode_base64 || updated.cashier_url !== activeOrder?.cashier_url) {
          renderOrder(sku, updated, options);
          if (!['pending', 'pending_review', 'payment_unknown', 'paid_awaiting_stock'].includes(updated.status) || (updated.status === 'pending' && isOrderWindowEnded(updated))) {
            stopPolling();
          }
        }
      } catch (_) {}
    }, 5200);
  }

  function findLiveOrder(ordersList, targetSku) {
    const list = Array.isArray(ordersList) ? ordersList : [];
    for (const st of LIVE_STATUSES) {
      const hit = list.find(o => o.sku === targetSku && o.status === st && !isOrderWindowEnded(o));
      if (hit) return hit;
    }
    return null;
  }

  function findAnyBlockingOrder(ordersList) {
    const list = Array.isArray(ordersList) ? ordersList : [];
    for (const st of LIVE_STATUSES) {
      const liveHit = list.find(o => o.status === st && !isOrderWindowEnded(o));
      if (liveHit) return liveHit;
    }
    return list.find(o => isOrderWindowEnded(o) && o.status !== 'cancelled' && o.status !== 'paid') || null;
  }

  async function resolveLatestEndedOrder(accountId, list) {
    const latestEnded = (Array.isArray(list) ? list : []).find(o =>
      ['pending', 'payment_unknown', 'expired'].includes(o.status) && isOrderWindowEnded(o)
    );
    if (!latestEnded) return { paidOrder: null };

    const refreshed = await tryRefreshOrder(latestEnded.id, true);
    const current = refreshed && !refreshed._refreshError && !refreshed._skippedCooldown ? refreshed : latestEnded;
    if (current.status === 'paid') return { paidOrder: current };

    if (canCancelUnclaimedOrder(current)) {
      const cancelRes = await tryCancelOrder(current.id, 'auto_close_expired', false);
      if (cancelRes.order?.status === 'paid') return { paidOrder: cancelRes.order };
    }
    clearAccountSessionKeys(accountId);
    return { paidOrder: null };
  }

  async function beginCheckout(sku, link) {
    if (!sku || link.dataset.checkoutBusy === 'true') return;
    if (link.dataset.skuUnavailable === 'true' || link.getAttribute('aria-disabled') === 'true') {
      const view = openModal(sku, '「' + titleFor(sku) + '」目前后端服务器（api.tboxapp.top）尚未开启售卖开关或未导入体验卡库存。');
      const content = view.querySelector('[data-checkout-content]');
      const fallback = document.querySelector('#compare-hours [data-account-checkout]');
      if (fallback) {
        const buy1hBtn = document.createElement('button');
        buy1hBtn.type = 'button';
        buy1hBtn.className = 'button checkout-dialog__link';
        buy1hBtn.textContent = '改买 1 小时（¥20）立即扫码测试';
        buy1hBtn.addEventListener('click', () => {
          view.close();
          void beginCheckout('tbox_day_1h_v9', fallback);
        });
        content.append(buy1hBtn);
      } else {
        const go = document.createElement('a');
        go.className = 'button checkout-dialog__link';
        go.href = 'pricing.html#compare-hours';
        go.textContent = '查看并购买 1 小时（¥20）起步包';
        content.append(go);
      }
      return;
    }

    link.dataset.checkoutBusy = 'true';
    link.setAttribute('aria-busy', 'true');
    const originalText = link.textContent;
    link.textContent = '正在准备收款码…';
    let accountId = '';

    try {
      const user = await readSession();
      if (!user) {
        sessionStorage.setItem(pendingKey, sku);
        const returnUrl = new URL(window.location.href);
        returnUrl.searchParams.set('checkout_sku', sku);
        window.location.assign('account.html?return_to=' + encodeURIComponent(returnUrl.href));
        return;
      }
      accountId = user.account_id;

      openModal(sku, '正在拉取订单与生成收款二维码…');
      const ordersData = await api('/account/api/orders');
      const ordersList = Array.isArray(ordersData?.orders) ? ordersData.orders : [];

      const sameLive = findLiveOrder(ordersList, sku);
      if (sameLive) {
        renderOrder(sku, sameLive, { accountId, targetSku: sku });
        startPolling(sku, sameLive, { accountId, targetSku: sku });
        return;
      }

      const { paidOrder } = await resolveLatestEndedOrder(accountId, ordersList);
      if (paidOrder && paidOrder.sku === sku) {
        renderOrder(sku, paidOrder, { accountId, targetSku: sku, customNotice: '刚才的订单已完成支付到账：' });
        return;
      }

      const config = await fetchConfig() || await api('/account/api/config');
      const spec = (config.catalog?.domestic || []).find(item => item.id === sku);
      if (!spec?.purchasing_open) {
        const view = openModal(sku, '');
        view.querySelector('[data-checkout-status]').textContent = '该套餐当前暂未开放线上购买，请选择已开放的正式时长包。';
        return;
      }

      const key = 'tbox-purchase-' + accountId + '-' + sku;
      const priorId = sessionStorage.getItem(key + ':order');
      if (priorId) {
        const priorOrder = ordersList.find(o => o.id === priorId);
        if (!priorOrder || ['paid', 'cancelled', 'expired'].includes(priorOrder.status) || isOrderWindowEnded(priorOrder)) {
          clearSkuSessionKey(sku);
        }
      }

      const order = await createFreshOrder(accountId, sku, false);
      renderOrder(sku, order, { accountId, targetSku: sku });
      startPolling(sku, order, { accountId, targetSku: sku });
    } catch (error) {
      const msg = String(error?.message || '');
      if (error.status === 409 || /原订单|恢复|重复|未完成|pending|expired/i.test(msg)) {
        if (/限购一次/.test(msg)) {
          const view = openModal(sku, msg);
          const acc = document.createElement('a');
          acc.className = 'button checkout-dialog__link';
          acc.href = 'account.html';
          acc.textContent = '去账户中心查看体验订单';
          view.querySelector('[data-checkout-content]').append(acc);
          return;
        }
        try {
          const freshData = await api('/account/api/orders');
          let stuck = findAnyBlockingOrder(freshData?.orders);
          if (stuck && isOrderWindowEnded(stuck) && canCancelUnclaimedOrder(stuck)) {
            const refreshed = await tryRefreshOrder(stuck.id, true);
            const afterRefresh = refreshed && !refreshed._refreshError && !refreshed._skippedCooldown ? refreshed : stuck;
            if (afterRefresh.status === 'paid') {
              renderOrder(afterRefresh.sku || sku, afterRefresh, { accountId, targetSku: sku, customNotice: '刚才的订单已完成支付，已为你打开到账详情：' });
              return;
            }
            const cancelRes = await tryCancelOrder(afterRefresh.id, 'auto_close_409', false);
            if (cancelRes.cancelled && accountId) {
              const newOrder = await createFreshOrder(accountId, sku, true);
              renderOrder(sku, newOrder, { accountId, targetSku: sku, customNotice: '原 5 分钟超时未付订单已自动关闭，已为你生成全新收款码：' });
              startPolling(sku, newOrder, { accountId, targetSku: sku });
              return;
            }
            stuck = afterRefresh;
          }

          if (stuck) {
            const ended = isOrderWindowEnded(stuck);
            const sameSku = stuck.sku === sku;
            let notice = '';
            if (ended) {
              notice = '旧订单（' + titleFor(stuck.sku) + '）已满 5 分钟有效期，若尚未付款可关闭后重开，若已付款请提交单号核验：';
            } else if (sameSku) {
              notice = '为你接回正在 5 分钟有效期内的原订单，手机扫下方收款码即可直接付款：';
            } else {
              notice = '你账户下有一笔「' + titleFor(stuck.sku) + '」尚在 5 分钟有效期内。你可以直接扫码完成，或点下方放弃原单改买「' + titleFor(sku) + '」：';
            }
            renderOrder(stuck.sku || sku, stuck, { accountId, targetSku: sku, customNotice: notice });
            startPolling(stuck.sku || sku, stuck, { accountId, targetSku: sku });
            return;
          }
        } catch (_) {}
      }
      const view = openModal(sku, '');
      view.querySelector('[data-checkout-status]').textContent = msg || '创建订单时遇到网络波动，请稍后重试或去账户中心查看。';
      const content = view.querySelector('[data-checkout-content]');
      const acc = document.createElement('a');
      acc.className = 'checkout-dialog__account';
      acc.href = 'account.html';
      acc.textContent = '去账户中心查看订单状态';
      content.append(acc);
    } finally {
      link.dataset.checkoutBusy = 'false';
      link.removeAttribute('aria-busy');
      link.textContent = (link.dataset.skuUnavailable === 'true') ? '体验通道维护中（可选 ¥20 起步）' : (link.dataset.checkoutLabel || originalText);
    }
  }

  async function syncCatalogAvailability() {
    const config = await fetchConfig();
    const list = config?.catalog?.domestic;
    if (!Array.isArray(list)) return;

    const map = new Map(list.map(item => [item.id, item]));
    document.querySelectorAll('.offer-card[data-sku]').forEach(card => {
      const spec = map.get(card.dataset.sku);
      if (!spec || spec.purchasing_open !== false) return;

      card.dataset.skuClosed = 'true';
      card.classList.add('offer-card--unavailable');
      const tag = card.querySelector('.offer-tag, .ed-plan-tag');
      if (tag) tag.textContent = '暂未开放';
      const btn = card.querySelector('[data-account-checkout]');
      if (btn) {
        btn.dataset.skuUnavailable = 'true';
        btn.setAttribute('aria-disabled', 'true');
        btn.removeAttribute('href');
        btn.textContent = '体验通道维护中（可选 ¥20 起步）';
      }
    });
  }

  function bind() {
    const links = [...document.querySelectorAll('[data-account-checkout]')];
    links.forEach(link => {
      const card = link.closest('[data-sku]');
      const sku = card?.dataset.sku;
      if (!sku) return;
      link.dataset.checkoutLabel = link.textContent.trim();
      link.addEventListener('click', event => {
        event.preventDefault();
        void beginCheckout(sku, link);
      });
    });

    void syncCatalogAvailability();

    const querySku = new URLSearchParams(window.location.search).get('checkout_sku') || sessionStorage.getItem(pendingKey);
    if (querySku && links.some(link => link.closest('[data-sku]')?.dataset.sku === querySku)) {
      sessionStorage.removeItem(pendingKey);
      const target = links.find(link => link.closest('[data-sku]')?.dataset.sku === querySku);
      void beginCheckout(querySku, target);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
})();
