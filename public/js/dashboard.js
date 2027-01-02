(() => {
  const state = {
    playgroundMode: 'text',
    qrPollTimer: null,
    qrAccountId: null,
    qrStatus: null,
    qrPairingAvailable: false,
    qrAuthenticated: false,
    qrAuthenticatedDeadline: null,
    keepQrPollingAfterClose: false,
    qrSuccessNotified: false,
  };

  const el = {
    status: document.getElementById('dash-status'),
    statConnected: document.getElementById('stat-connected'),
    statQuota: document.getElementById('stat-quota'),
    statMessagesToday: document.getElementById('stat-messages-today'),
    statMessages7Days: document.getElementById('stat-messages-7-days'),
    statMessagesMonth: document.getElementById('stat-messages-month'),
    statMessagesOverall: document.getElementById('stat-messages-overall'),
    refreshBtn: document.getElementById('refresh-accounts-btn'),
    createForm: document.getElementById('create-account-form'),
    accountLabel: document.getElementById('account-label'),
    accountsList: document.getElementById('accounts-list'),
    sendForm: document.getElementById('send-message-form'),
    pgTabText: document.getElementById('pg-tab-text'),
    pgTabMedia: document.getElementById('pg-tab-media'),
    pgTabCheck: document.getElementById('pg-tab-check'),
    pgTextFields: document.getElementById('pg-text-fields'),
    pgMediaFields: document.getElementById('pg-media-fields'),
    msgApiKey: document.getElementById('msg-api-key'),
    msgTo: document.getElementById('msg-to'),
    msgBody: document.getElementById('msg-body'),
    mediaKind: document.getElementById('media-kind'),
    mediaUrl: document.getElementById('media-url'),
    mediaCaption: document.getElementById('media-caption'),
    curlPreview: document.getElementById('curl-preview'),
    copyCurlBtn: document.getElementById('copy-curl-btn'),
    pgResponse: document.getElementById('pg-response'),
    qrDialog: document.getElementById('qr-dialog'),
    qrDialogStatus: document.getElementById('qr-dialog-status'),
    qrImage: document.getElementById('qr-image'),
    qrInstructions: document.getElementById('qr-instructions'),
    qrMethodButton: document.getElementById('qr-method-button'),
    phoneMethodButton: document.getElementById('phone-method-button'),
    qrMethodPanel: document.getElementById('qr-method-panel'),
    phoneMethodPanel: document.getElementById('phone-method-panel'),
    pairingCodeForm: document.getElementById('pairing-code-form'),
    pairingPhoneNumber: document.getElementById('pairing-phone-number'),
    requestPairingCodeButton: document.getElementById('request-pairing-code-button'),
    pairingCodeResult: document.getElementById('pairing-code-result'),
    pairingCode: document.getElementById('pairing-code'),
  };

  function showStatus(msg, type = 'success') {
    el.status.textContent = msg;
    el.status.className = `p-4 rounded-xl text-sm font-medium ${
      type === 'error'
        ? 'bg-red-50 text-red-800 border border-red-200'
        : type === 'info'
          ? 'bg-sky-50 text-sky-800 border border-sky-200'
          : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
    }`;
    el.status.classList.remove('hidden');
  }

  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function renderAccounts(accounts) {
    el.accountsList.replaceChildren();
    if (accounts.length === 0) {
      const p = document.createElement('p');
      p.className = 'text-sm text-slate-500';
      p.textContent = 'No WhatsApp instances connected yet. Add one above to scan a QR code and receive your API key.';
      el.accountsList.appendChild(p);
      return;
    }

    for (const acc of accounts) {
      const card = document.createElement('div');
      card.className = 'border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/40';

      const top = document.createElement('div');
      top.className = 'flex flex-wrap items-center justify-between gap-2';

      const left = document.createElement('div');
      left.className = 'flex min-w-0 flex-wrap items-center gap-2';
      const title = document.createElement('strong');
      title.className = 'text-slate-900';
      title.textContent = acc.label;
      left.appendChild(title);

      if (acc.phone_number) {
        const phone = document.createElement('span');
        phone.className = 'text-xs text-slate-500';
        phone.textContent = `+${acc.phone_number}`;
        left.appendChild(phone);
      }

      const badge = document.createElement('span');
      badge.className = `px-2.5 py-0.5 rounded-full text-xs font-semibold ${
        acc.status === 'connected'
          ? 'bg-emerald-100 text-emerald-800'
          : 'bg-slate-200 text-slate-700'
      }`;
      badge.textContent = acc.status;
      left.appendChild(badge);

      const actions = document.createElement('div');
      actions.className = 'flex flex-wrap gap-2';

      if (acc.status !== 'connected' && acc.status !== 'authenticated') {
        const qrBtn = document.createElement('button');
        qrBtn.type = 'button';
        qrBtn.className = 'px-3 py-1.5 rounded-lg bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700';
        qrBtn.textContent = acc.status === 'failed' ? 'Retry connection' : 'Connect';
        qrBtn.addEventListener('click', () => openQrModal(acc.id, acc.status === 'failed'));
        actions.appendChild(qrBtn);
      } else if (acc.status === 'authenticated') {
        const connecting = document.createElement('span');
        connecting.className = 'px-3 py-1.5 text-xs font-medium text-slate-500';
        connecting.textContent = 'Finishing connection...';
        actions.appendChild(connecting);
      }

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50';
      useBtn.textContent = 'Use in Playground';
      useBtn.addEventListener('click', () => {
        el.msgApiKey.value = acc.api_key;
        updateCurlPreview();
        el.msgTo.focus();
      });
      actions.appendChild(useBtn);

      const regenBtn = document.createElement('button');
      regenBtn.type = 'button';
      regenBtn.className = 'px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50';
      regenBtn.textContent = 'Regenerate Key';
      regenBtn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/accounts/${acc.id}/regenerate-key`, { method: 'POST' });
          showStatus('API key regenerated.');
          await loadAccounts();
        } catch (err) {
          showStatus(err.message, 'error');
        }
      });
      actions.appendChild(regenBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'px-3 py-1.5 rounded-lg border border-red-200 bg-white text-xs font-semibold text-red-700 hover:bg-red-50';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/accounts/${acc.id}`, { method: 'DELETE' });
          showStatus('WhatsApp instance deleted.');
          await loadAccounts();
        } catch (err) {
          showStatus(err.message, 'error');
        }
      });
      actions.appendChild(delBtn);

      top.append(left, actions);

      const keyRow = document.createElement('div');
      keyRow.className = 'flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2';
      const keyLabel = document.createElement('span');
      keyLabel.className = 'text-xs font-semibold text-slate-500';
      keyLabel.textContent = 'API Key:';
      const keyCode = document.createElement('code');
      keyCode.className = 'text-xs font-mono text-slate-800 break-all flex-1';
      keyCode.textContent = acc.api_key;
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'px-2.5 py-1 rounded border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', async () => {
        await navigator.clipboard.writeText(acc.api_key);
        showStatus('API key copied to clipboard.');
      });
      keyRow.append(keyLabel, keyCode, copyBtn);

      const whRow = document.createElement('div');
      whRow.className = 'flex flex-wrap items-center gap-2';
      const whInput = document.createElement('input');
      whInput.type = 'url';
      whInput.placeholder = 'Incoming webhook URL (https://your-app.com/webhook)';
      whInput.value = acc.webhook_url || '';
      whInput.className = 'w-full min-w-0 sm:w-auto sm:min-w-[220px] flex-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm';
      const whBtn = document.createElement('button');
      whBtn.type = 'button';
      whBtn.className = 'px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50';
      whBtn.textContent = 'Save Webhook';
      whBtn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/accounts/${acc.id}/webhook`, {
            method: 'PATCH',
            body: JSON.stringify({ webhook_url: whInput.value.trim() }),
          });
          showStatus(whInput.value.trim() ? 'Webhook URL saved.' : 'Webhook URL cleared.');
        } catch (err) {
          showStatus(err.message, 'error');
        }
      });
      whRow.append(whInput, whBtn);

      card.append(top, keyRow, whRow);
      el.accountsList.appendChild(card);
    }
  }

  async function loadAccounts() {
    const data = await apiFetch('/api/accounts');
    el.statConnected.textContent = String(data.connectedCount);
    el.statQuota.textContent = `${data.totalAccounts} / ${data.maxAccounts}`;
    el.statMessagesToday.textContent = String(data.messageMetrics?.today || 0);
    el.statMessages7Days.textContent = String(data.messageMetrics?.last7Days || 0);
    el.statMessagesMonth.textContent = String(data.messageMetrics?.lastMonth || 0);
    el.statMessagesOverall.textContent = String(data.messageMetrics?.overall || 0);
    const bar = document.getElementById('quota-bar');
    if (bar) {
      const pct = Math.min(100, Math.round((data.totalAccounts / Math.max(1, data.maxAccounts)) * 100));
      bar.style.width = `${pct}%`;
    }
    renderAccounts(data.accounts);
  }

  function setConnectionMethod(method) {
    const useQr = method === 'qr';
    el.qrMethodPanel.hidden = !useQr;
    el.phoneMethodPanel.hidden = useQr;
    el.qrMethodButton.setAttribute('aria-selected', String(useQr));
    el.phoneMethodButton.setAttribute('aria-selected', String(!useQr));
    el.qrMethodButton.className = `rounded-lg px-3 py-2 text-sm font-semibold ${
      useQr ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-700'
    }`;
    el.phoneMethodButton.className = `rounded-lg px-3 py-2 text-sm font-semibold ${
      useQr ? 'bg-slate-100 text-slate-700' : 'bg-brand-600 text-white'
    }`;
  }

  async function openQrModal(accountId, retry = false) {
    if (state.qrPollTimer) clearInterval(state.qrPollTimer);
    state.qrAccountId = accountId;
    state.qrStatus = null;
    state.qrPairingAvailable = false;
    state.qrAuthenticated = false;
    state.qrAuthenticatedDeadline = null;
    state.keepQrPollingAfterClose = false;
    state.qrSuccessNotified = false;
    el.qrDialogStatus.textContent = 'Generating QR code...';
    el.qrImage.hidden = true;
    el.qrInstructions.textContent = 'Waiting for the QR code...';
    el.qrInstructions.hidden = false;
    el.pairingCodeResult.hidden = true;
    el.pairingCode.textContent = '';
    setConnectionMethod('qr');
    el.qrDialog.showModal();

    const poll = async () => {
      try {
        const data = await apiFetch(`/api/accounts/${accountId}/qr`);
        state.qrStatus = data.status;
        state.qrPairingAvailable = data.status === 'qr_ready' && Boolean(data.qrDataUrl);

        if (data.status === 'connected') {
          el.qrDialogStatus.textContent = 'WhatsApp connected successfully.';
          clearInterval(state.qrPollTimer);
          state.qrPollTimer = null;
          if (el.qrDialog.open) el.qrDialog.close();
          const shouldNotify = !state.qrSuccessNotified;
          state.qrSuccessNotified = true;
          if (shouldNotify) {
            const phone = data.phoneNumber ? `+${data.phoneNumber} is connected.` : 'Your WhatsApp number is connected.';
            if (window.Swal?.fire) {
              await window.Swal.fire({
                icon: 'success',
                title: 'WhatsApp connected!',
                text: phone,
              });
            } else {
              showStatus(`WhatsApp connected successfully. ${phone}`);
            }
          }
          await loadAccounts().catch((err) => showStatus(err.message, 'error'));
          return;
        }

        if (data.status === 'failed') {
          clearInterval(state.qrPollTimer);
          state.qrPollTimer = null;
          el.qrDialogStatus.textContent = data.error || 'WhatsApp failed to initialize. Check the server logs for details.';
          showStatus(el.qrDialogStatus.textContent, 'error');
          await loadAccounts().catch((err) => showStatus(err.message, 'error'));
          return;
        }

        if (data.status === 'authenticated') {
          el.qrDialogStatus.textContent = 'WhatsApp authenticated. Finishing the connection...';
          if (!state.qrAuthenticated) {
            state.qrAuthenticated = true;
            state.qrAuthenticatedDeadline = Date.now() + 120000;
            showStatus('WhatsApp authenticated. Finishing the connection...', 'info');
            if (el.qrDialog.open) {
              state.keepQrPollingAfterClose = true;
              el.qrDialog.close();
            }
            await loadAccounts().catch((err) => showStatus(err.message, 'error'));
          } else if (Date.now() >= state.qrAuthenticatedDeadline) {
            clearInterval(state.qrPollTimer);
            state.qrPollTimer = null;
            showStatus('WhatsApp is authenticated but still finishing the connection. Refresh status to check again.', 'info');
          }
          return;
        }

        if (state.qrAuthenticated && data.status === 'disconnected') {
          clearInterval(state.qrPollTimer);
          state.qrPollTimer = null;
          if (el.qrDialog.open) el.qrDialog.close();
          showStatus('WhatsApp could not finish connecting. Try starting the connection again.', 'error');
          await loadAccounts().catch((err) => showStatus(err.message, 'error'));
          return;
        }

        if (data.qrDataUrl) {
          el.qrImage.src = data.qrDataUrl;
          el.qrImage.hidden = false;
          el.qrInstructions.hidden = true;
          el.qrInstructions.textContent = 'Open WhatsApp > Linked Devices > Link a Device and scan this QR code.';
          el.qrDialogStatus.textContent = 'WhatsApp is ready to connect.';
        } else {
          el.qrImage.hidden = true;
          el.qrInstructions.hidden = false;
          el.qrInstructions.textContent = 'Waiting for the QR code...';
          el.qrDialogStatus.textContent = `Status: ${data.status}. Preparing the connection...`;
        }

        if (data.pairingCode) {
          el.pairingCode.textContent = data.pairingCode;
          el.pairingCodeResult.hidden = false;
        }
      } catch (err) {
        el.qrDialogStatus.textContent = err.message;
      }
    };

    if (retry) {
      el.qrDialogStatus.textContent = 'Retrying WhatsApp Web initialization...';
      try {
        await apiFetch(`/api/accounts/${accountId}/retry`, { method: 'POST' });
      } catch (err) {
        el.qrDialogStatus.textContent = err.message;
        return;
      }
    }

    await poll();
    if (!['connected', 'failed'].includes(state.qrStatus)) {
      if (state.qrPollTimer) clearInterval(state.qrPollTimer);
      state.qrPollTimer = setInterval(poll, 1000);
    }
  }

  el.qrMethodButton.addEventListener('click', () => setConnectionMethod('qr'));
  el.phoneMethodButton.addEventListener('click', () => setConnectionMethod('phone'));

  el.qrImage.addEventListener('load', () => {
    if (!el.qrImage.hidden) {
      el.qrDialogStatus.textContent = 'QR code loaded. Scan it with WhatsApp to connect.';
    }
  });
  el.qrImage.addEventListener('error', () => {
    if (!el.qrImage.hidden) {
      el.qrDialogStatus.textContent = 'QR data was received but could not be displayed. Check the browser console and app logs.';
    }
  });

  el.pairingCodeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.qrPairingAvailable) {
      el.qrDialogStatus.textContent = 'WhatsApp is still preparing. Wait for the QR code to appear, then request a pairing code.';
      return;
    }

    el.qrDialogStatus.textContent = 'Requesting a pairing code...';
    el.pairingCodeResult.hidden = true;
    try {
      const data = await apiFetch(`/api/accounts/${state.qrAccountId}/pairing-code`, {
        method: 'POST',
        body: JSON.stringify({ phone_number: el.pairingPhoneNumber.value.trim() }),
      });
      el.pairingCode.textContent = data.pairingCode;
      el.pairingCodeResult.hidden = false;
      el.qrDialogStatus.textContent = 'Enter the code in WhatsApp to finish connecting.';
    } catch (err) {
      el.qrDialogStatus.textContent = err.message;
    }
  });

  el.qrDialog.addEventListener('close', () => {
    el.qrDialog.returnValue = '';
    if (state.keepQrPollingAfterClose) {
      state.keepQrPollingAfterClose = false;
      return;
    }
    if (state.qrPollTimer) {
      clearInterval(state.qrPollTimer);
      state.qrPollTimer = null;
    }
  });

  function buildPlaygroundRequest() {
    const apiKey = el.msgApiKey.value.trim() || 'YOUR_API_KEY';
    const to = el.msgTo.value.trim() || '+254712345678';
    if (state.playgroundMode === 'check') {
      return { endpoint: '/api/v2/numbers/check', apiKey, payload: { phone: to } };
    }
    if (state.playgroundMode === 'media') {
      return {
        endpoint: '/api/v2/messages',
        apiKey,
        payload: {
          to,
          type: 'media',
          media: {
            kind: el.mediaKind.value,
            url: el.mediaUrl.value.trim() || 'https://example.com/receipt.png',
            caption: el.mediaCaption.value.trim() || undefined,
          },
        },
      };
    }
    return {
      endpoint: '/api/v2/messages',
      apiKey,
      payload: { to, type: 'text', text: el.msgBody.value || 'Hello from Wapify!' },
    };
  }

  function updateCurlPreview() {
    const { endpoint, apiKey, payload } = buildPlaygroundRequest();
    el.curlPreview.textContent =
      `curl -X POST ${window.location.origin}${endpoint} \\\n` +
      `  -H "Authorization: Bearer ${apiKey}" \\\n` +
      `  -H "Content-Type: application/json" \\\n` +
      `  -d '${JSON.stringify(payload, null, 2)}'`;
  }

  function setPlaygroundMode(mode) {
    state.playgroundMode = mode;
    const tabs = { text: el.pgTabText, media: el.pgTabMedia, check: el.pgTabCheck };
    for (const [key, btn] of Object.entries(tabs)) {
      const active = key === mode;
      btn.className = `pg-tab py-2.5 rounded-lg font-semibold text-sm ${
        active ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-700'
      }`;
      btn.setAttribute('aria-selected', String(active));
    }

    function setDashboardView(view) {
      const sections = document.querySelectorAll('[data-dashboard-section]');
      sections.forEach((section) => {
        section.classList.toggle('hidden', section.dataset.dashboardSection !== view);
      });
      document.querySelectorAll('[data-dashboard-view]').forEach((link) => {
        const active = link.dataset.dashboardView === view;
        link.classList.toggle('bg-brand-50', active);
        link.classList.toggle('text-brand-700', active);
        link.classList.toggle('font-semibold', active);
      });
    }

    function closeDashboardDrawer() {
      const drawer = document.getElementById('dashboard-mobile-drawer');
      const overlay = document.getElementById('dashboard-drawer-overlay');
      drawer?.classList.add('translate-x-full');
      overlay?.classList.add('hidden');
    }

    document.getElementById('dashboard-drawer-open')?.addEventListener('click', () => {
      document.getElementById('dashboard-mobile-drawer')?.classList.remove('translate-x-full');
      document.getElementById('dashboard-drawer-overlay')?.classList.remove('hidden');
    });
    document.getElementById('dashboard-drawer-close')?.addEventListener('click', closeDashboardDrawer);
    document.getElementById('dashboard-drawer-overlay')?.addEventListener('click', closeDashboardDrawer);
    document.querySelectorAll('[data-dashboard-view]').forEach((link) => {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        setDashboardView(link.dataset.dashboardView);
        closeDashboardDrawer();
      });
    });
    el.pgTextFields.classList.toggle('hidden', mode !== 'text');
    el.pgMediaFields.classList.toggle('hidden', mode !== 'media');
    el.msgBody.required = mode === 'text';
    el.mediaUrl.required = mode === 'media';
    updateCurlPreview();
  }

  el.pgTabText.addEventListener('click', () => setPlaygroundMode('text'));
  el.pgTabMedia.addEventListener('click', () => setPlaygroundMode('media'));
  el.pgTabCheck.addEventListener('click', () => setPlaygroundMode('check'));
  for (const input of [el.msgApiKey, el.msgTo, el.msgBody, el.mediaKind, el.mediaUrl, el.mediaCaption]) {
    input.addEventListener('input', updateCurlPreview);
    input.addEventListener('change', updateCurlPreview);
  }

  el.copyCurlBtn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(el.curlPreview.textContent);
    showStatus('cURL snippet copied to clipboard.');
  });

  el.refreshBtn.addEventListener('click', () => loadAccounts().catch((e) => showStatus(e.message, 'error')));

  el.createForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await apiFetch('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ label: el.accountLabel.value.trim() }),
      });
      el.accountLabel.value = '';
      await loadAccounts();
      await openQrModal(data.account.id);
    } catch (err) {
      showStatus(err.message, 'error');
    }
  });

  el.sendForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { endpoint, apiKey, payload } = buildPlaygroundRequest();
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      el.pgResponse.textContent = JSON.stringify(data, null, 2);
      el.pgResponse.classList.remove('hidden');
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      showStatus(state.playgroundMode === 'check' ? 'Number check completed.' : 'Message sent!');
    } catch (err) {
      showStatus(err.message, 'error');
    }
  });

  const sidebarLogoutBtn = document.getElementById('sidebar-logout-btn');
  if (sidebarLogoutBtn) {
    sidebarLogoutBtn.addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
      localStorage.removeItem('wa_api_token');
      window.location.href = '/';
    });
  }

  setPlaygroundMode('text');
  setDashboardView('overview');
  loadAccounts().catch((err) => showStatus(err.message, 'error'));
})();
