(() => {
  const state = {
    accounts: [],
    plans: [],
    payments: [],
    paymentUsers: [],
    paymentLimit: 25,
    paymentOffset: 0,
    paymentUserLimit: 25,
    paymentUserOffset: 0,
    paymentTotal: 0,
    paymentUserTotal: 0,
    activityLimit: 10,
    activityOffset: 0,
    activityTotal: 0,
    activityFilterAction: '',
    activityFilterUser: '',
    notificationLimit: 10,
    notificationOffset: 0,
    notificationTotal: 0,
    adminWhatsAppAccount: null,
    adminWhatsAppMetrics: null,
    adminWhatsAppTimer: null,
  };

  const el = {
    status: document.getElementById('admin-status'),
    refreshBtn: document.getElementById('refresh-admin-btn'),
    instanceSearch: document.getElementById('instance-search'),
    kpiUsers: document.getElementById('kpi-users'),
    kpiConnected: document.getElementById('kpi-connected'),
    kpiSent: document.getElementById('kpi-sent'),
    kpiSentToday: document.getElementById('kpi-sent-today'),
    kpiSent7Days: document.getElementById('kpi-sent-7-days'),
    kpiSentMonth: document.getElementById('kpi-sent-month'),
    kpiFailed: document.getElementById('kpi-failed'),
    kpiLifetimePayments: document.getElementById('kpi-payments-lifetime'),
    kpiMonthlyPayments: document.getElementById('kpi-payments-monthly'),
    kpiSuccessfulPayments: document.getElementById('kpi-successful-payments'),
    kpiPendingPayments: document.getElementById('kpi-pending-payments'),
    plansGrid: document.getElementById('admin-plans-grid'),
    usersBody: document.getElementById('admin-users-body'),
    accountsBody: document.getElementById('admin-accounts-body'),
    activityBody: document.getElementById('admin-activity-body'),
    activityActionFilter: document.getElementById('activity-action-filter'),
    activityUserFilter: document.getElementById('activity-user-filter'),
    activityApplyFilters: document.getElementById('activity-apply-filters'),
    activityClearFilters: document.getElementById('activity-clear-filters'),
    activityPage: document.getElementById('admin-activity-page'),
    activityPrev: document.getElementById('admin-activity-prev'),
    activityNext: document.getElementById('admin-activity-next'),
    notificationsBody: document.getElementById('admin-notifications-body'),
    notificationsPage: document.getElementById('admin-notifications-page'),
    notificationsPrev: document.getElementById('admin-notifications-prev'),
    notificationsNext: document.getElementById('admin-notifications-next'),
    sendMessageForm: document.getElementById('admin-send-message-form'),
    messageUser: document.getElementById('admin-message-user'),
    messageRecipient: document.getElementById('admin-message-recipient'),
    messageText: document.getElementById('admin-message-text'),
    resendReceiptForm: document.getElementById('admin-resend-receipt-form'),
    receiptReference: document.getElementById('admin-receipt-reference'),
    messageTerminal: document.getElementById('admin-message-terminal'),
    messageTerminalClear: document.getElementById('admin-message-terminal-clear'),
    adminWaCreate: document.getElementById('admin-wa-create'),
    adminWaEmpty: document.getElementById('admin-wa-empty'),
    adminWaDetails: document.getElementById('admin-wa-details'),
    adminWaNumber: document.getElementById('admin-wa-number'),
    adminWaStatus: document.getElementById('admin-wa-status'),
    adminWaSent: document.getElementById('admin-wa-sent'),
    adminWaFailed: document.getElementById('admin-wa-failed'),
    adminWaNotifications: document.getElementById('admin-wa-notifications'),
    adminWaLastConnected: document.getElementById('admin-wa-last-connected'),
    adminWaConnect: document.getElementById('admin-wa-connect'),
    adminWaDisconnect: document.getElementById('admin-wa-disconnect'),
    adminWaQrStatus: document.getElementById('admin-wa-qr-status'),
    adminWaQr: document.getElementById('admin-wa-qr'),
    adminWaDialog: document.getElementById('admin-wa-connect-dialog'),
    adminWaDialogClose: document.getElementById('admin-wa-dialog-close'),
    adminWaDialogError: document.getElementById('admin-wa-dialog-error'),
    adminWaQrTab: document.getElementById('admin-wa-qr-tab'),
    adminWaPhoneTab: document.getElementById('admin-wa-phone-tab'),
    adminWaQrPanel: document.getElementById('admin-wa-qr-panel'),
    adminWaPhoneForm: document.getElementById('admin-wa-phone-form'),
    adminWaPhone: document.getElementById('admin-wa-phone'),
    adminWaRequestCode: document.getElementById('admin-wa-request-code'),
    adminWaCodeResult: document.getElementById('admin-wa-code-result'),
    adminWaCode: document.getElementById('admin-wa-code'),
    adminWaQrPlaceholder: document.getElementById('admin-wa-qr-placeholder'),
    adminWaCreateForm: document.getElementById('admin-wa-create-form'),
    adminWaName: document.getElementById('admin-wa-name'),
    paymentsBody: document.getElementById('admin-payments-body'),
    paymentUsersBody: document.getElementById('admin-payment-users-body'),
    paymentsPage: document.getElementById('admin-payments-page'),
    paymentUsersPage: document.getElementById('admin-payment-users-page'),
    paymentsPrev: document.getElementById('admin-payments-prev'),
    paymentsNext: document.getElementById('admin-payments-next'),
    paymentUsersPrev: document.getElementById('admin-payment-users-prev'),
    paymentUsersNext: document.getElementById('admin-payment-users-next'),
  };

  function showStatus(msg, type = 'success') {
    el.status.textContent = msg;
    el.status.className = `p-3.5 rounded-xl text-sm font-medium ${
      type === 'error'
        ? 'bg-red-50 text-red-800 border border-red-200'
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

  function formatKsh(amount) {
    return `Ksh ${Number(amount || 0).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;
  }

  function appendMessageTerminal(message, type = 'info') {
    const terminal = el.messageTerminal;
    const placeholder = terminal.querySelector('p.text-slate-500');
    if (placeholder) placeholder.remove();

    const line = document.createElement('div');
    const timestamp = new Date().toLocaleTimeString('en-KE', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const color = type === 'error'
      ? 'text-red-300'
      : type === 'success'
        ? 'text-emerald-300'
        : type === 'warning'
          ? 'text-amber-300'
          : 'text-sky-300';
    line.className = `${color} break-words`;
    line.textContent = `[${timestamp}] ${message}`;
    terminal.appendChild(line);
    terminal.scrollTop = terminal.scrollHeight;
  }

  function statusBadge(status) {
    const styles = {
      connected: 'bg-emerald-100 text-emerald-800',
      qr_ready: 'bg-amber-100 text-amber-800',
      authenticated: 'bg-sky-100 text-sky-800',
      failed: 'bg-red-100 text-red-800',
      disconnected: 'bg-slate-200 text-slate-700',
    };
    const span = document.createElement('span');
    span.className = `px-2.5 py-0.5 rounded-full text-xs font-semibold ${styles[status] || styles.disconnected}`;
    span.textContent = status;
    return span;
  }

  function renderPlanPricing() {
    el.plansGrid.replaceChildren();
    for (const plan of state.plans) {
      const card = document.createElement('article');
      card.className = 'rounded-xl border border-slate-200 bg-slate-50 p-4';

      const title = document.createElement('h3');
      title.className = 'font-bold text-slate-900';
      title.textContent = plan.name;

      const quota = document.createElement('p');
      quota.className = 'mt-1 text-xs text-slate-500';
      quota.textContent = `Up to ${plan.max_accounts} WhatsApp ${plan.max_accounts === 1 ? 'instance' : 'instances'}`;

      const monthly = document.createElement('p');
      monthly.className = 'mt-3 text-sm font-semibold text-slate-800';
      monthly.textContent = plan.price_ksh === 0
        ? `Free trial · ${plan.billing_days} days`
        : `Monthly · Ksh ${Number(plan.price_ksh).toLocaleString()}`;

      const visibility = document.createElement('p');
      visibility.className = `mt-2 text-xs font-semibold ${Number(plan.is_public) ? 'text-emerald-700' : 'text-amber-700'}`;
      visibility.textContent = Number(plan.is_public) ? 'Visible on public pricing' : 'Hidden from public pricing';

      const visibilityBtn = document.createElement('button');
      visibilityBtn.type = 'button';
      visibilityBtn.className = 'mt-3 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-white';
      visibilityBtn.textContent = Number(plan.is_public) ? 'Hide from pricing' : 'Show on pricing';
      visibilityBtn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/admin/plans/${encodeURIComponent(plan.slug)}/visibility`, {
            method: 'PATCH',
            body: JSON.stringify({ is_public: !Number(plan.is_public) }),
          });
          showStatus(`${plan.name} is now ${Number(plan.is_public) ? 'hidden from' : 'visible on'} public pricing.`);
          await loadAll();
        } catch (err) {
          showStatus(err.message, 'error');
        }
      });

      card.append(title, quota, monthly, visibility);
      if (plan.price_ksh > 0 && Number(plan.supports_annual)) {
        const annual = document.createElement('p');
        annual.className = 'mt-1 text-sm font-semibold text-emerald-700';
        annual.textContent = `Annual · Ksh ${Number(plan.annual_price_ksh).toLocaleString()} / 12 months`;

        const savings = document.createElement('p');
        savings.className = 'mt-1 text-xs text-slate-500';
        savings.textContent = `20% off · Ksh ${Number(plan.annual_monthly_price_ksh).toLocaleString('en-KE', { maximumFractionDigits: 2 })}/month equivalent · 12-month minimum`;
        card.append(annual, savings);
      }
      card.appendChild(visibilityBtn);
      el.plansGrid.appendChild(card);
    }
  }

  function renderPayments() {
    el.paymentsBody.replaceChildren();
    if (state.payments.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 8;
      td.className = 'py-6 text-center text-sm text-slate-500';
      td.textContent = 'No payments found.';
      tr.appendChild(td);
      el.paymentsBody.appendChild(tr);
    }

    for (const payment of state.payments) {
      const tr = document.createElement('tr');
      const values = [
        payment.paid_at || payment.created_at
          ? new Date(payment.paid_at || payment.created_at).toLocaleString()
          : '-',
        payment.user_email,
        payment.plan_name,
        payment.billing_cycle,
        `${payment.currency} ${Number(payment.amount_ksh).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`,
        payment.status,
        payment.reference,
        formatKsh(payment.user_lifetime_paid_ksh),
      ];
      for (const [index, value] of values.entries()) {
        const td = document.createElement('td');
        td.className = `py-3 pr-4 text-xs ${index === 6 ? 'font-mono' : ''}`;
        td.textContent = value || '-';
        if (index === 5) {
          td.className += payment.status === 'successful'
            ? ' font-semibold text-emerald-700'
            : payment.status === 'pending'
              ? ' font-semibold text-amber-700'
              : ' font-semibold text-red-700';
        }
        tr.appendChild(td);
      }
      el.paymentsBody.appendChild(tr);
    }

    const first = state.paymentTotal === 0 ? 0 : state.paymentOffset + 1;
    const last = Math.min(state.paymentOffset + state.paymentLimit, state.paymentTotal);
    el.paymentsPage.textContent = `Showing ${first}–${last} of ${state.paymentTotal} payments`;
    el.paymentsPrev.disabled = state.paymentOffset === 0;
    el.paymentsNext.disabled = state.paymentOffset + state.paymentLimit >= state.paymentTotal;
  }

  function renderPaymentUsers() {
    el.paymentUsersBody.replaceChildren();
    if (state.paymentUsers.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'py-6 text-center text-sm text-slate-500';
      td.textContent = 'No users with payment activity.';
      tr.appendChild(td);
      el.paymentUsersBody.appendChild(tr);
    }

    for (const user of state.paymentUsers) {
      const tr = document.createElement('tr');
      const values = [
        user.user_email,
        Number(user.successful_payments).toLocaleString(),
        formatKsh(user.lifetime_paid_ksh),
        formatKsh(user.monthly_paid_ksh),
        user.last_paid_at ? new Date(user.last_paid_at).toLocaleString() : '-',
      ];
      for (const value of values) {
        const td = document.createElement('td');
        td.className = 'py-3 pr-4 text-xs';
        td.textContent = value || '-';
        tr.appendChild(td);
      }
      el.paymentUsersBody.appendChild(tr);
    }

    const first = state.paymentUserTotal === 0 ? 0 : state.paymentUserOffset + 1;
    const last = Math.min(state.paymentUserOffset + state.paymentUserLimit, state.paymentUserTotal);
    el.paymentUsersPage.textContent = `Showing ${first}–${last} of ${state.paymentUserTotal} users`;
    el.paymentUsersPrev.disabled = state.paymentUserOffset === 0;
    el.paymentUsersNext.disabled = state.paymentUserOffset + state.paymentUserLimit >= state.paymentUserTotal;
  }

  function renderActivity(logs) {
    el.activityBody.replaceChildren();
    if (logs.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'py-6 text-center text-sm text-slate-500';
      td.textContent = 'No activity logs found.';
      tr.appendChild(td);
      el.activityBody.appendChild(tr);
    }

    for (const row of logs) {
      const tr = document.createElement('tr');
      const cols = [
        new Date(row.created_at).toLocaleString(),
        row.user_email || 'System',
        row.action,
        row.account_label ? `${row.account_label}${row.phone_number ? ` (+${row.phone_number})` : ''}` : '-',
        row.details ? JSON.stringify(row.details) : '-',
      ];
      for (const text of cols) {
        const td = document.createElement('td');
        td.className = 'py-3 pr-4 text-xs';
        td.textContent = text;
        tr.appendChild(td);
      }
      el.activityBody.appendChild(tr);
    }

    const first = state.activityTotal === 0 ? 0 : state.activityOffset + 1;
    const last = Math.min(state.activityOffset + state.activityLimit, state.activityTotal);
    el.activityPage.textContent = `Showing ${first}–${last} of ${state.activityTotal} activity logs`;
    el.activityPrev.disabled = state.activityOffset === 0;
    el.activityNext.disabled = state.activityOffset + state.activityLimit >= state.activityTotal;
  }

  async function loadActivity() {
    const params = new URLSearchParams({
      limit: String(state.activityLimit),
      offset: String(state.activityOffset),
    });
    if (state.activityFilterAction) params.set('action', state.activityFilterAction);
    if (state.activityFilterUser) params.set('userEmail', state.activityFilterUser);
    const data = await apiFetch(`/api/admin/activity?${params.toString()}`);
    state.activityTotal = Number(data.total || 0);
    renderActivity(data.logs || []);
  }

  function renderNotifications(notifications) {
    el.notificationsBody.replaceChildren();
    if (notifications.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 8;
      td.className = 'py-6 text-center text-sm text-slate-500';
      td.textContent = 'No notification copies found.';
      tr.appendChild(td);
      el.notificationsBody.appendChild(tr);
    }

    for (const notification of notifications) {
      const tr = document.createElement('tr');
      const values = [
        new Date(notification.created_at).toLocaleString(),
        notification.user_email || 'System',
        notification.notification_type,
        notification.recipient || '-',
        notification.status,
        notification.message,
        notification.sent_at ? new Date(notification.sent_at).toLocaleString() : notification.error_message || '-',
        notification.media_url || '',
      ];
      for (const [index, value] of values.entries()) {
        const td = document.createElement('td');
        td.className = `py-3 pr-4 text-xs ${index === 5 ? 'max-w-md whitespace-normal break-words' : ''}`;
        if (index === 7 && value) {
          const link = document.createElement('a');
          link.href = value;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.className = 'font-semibold text-brand-700 hover:underline';
          link.textContent = notification.media_filename || 'Download PDF';
          td.appendChild(link);
        } else {
          td.textContent = value || '-';
        }
        tr.appendChild(td);
      }
      el.notificationsBody.appendChild(tr);
    }

    const first = state.notificationTotal === 0 ? 0 : state.notificationOffset + 1;
    const last = Math.min(state.notificationOffset + state.notificationLimit, state.notificationTotal);
    el.notificationsPage.textContent = `Showing ${first}–${last} of ${state.notificationTotal} notification copies`;
    el.notificationsPrev.disabled = state.notificationOffset === 0;
    el.notificationsNext.disabled = state.notificationOffset + state.notificationLimit >= state.notificationTotal;
  }

  async function loadNotifications() {
    const data = await apiFetch(
      `/api/admin/notifications?limit=${state.notificationLimit}&offset=${state.notificationOffset}`
    );
    state.notificationTotal = Number(data.total || 0);
    renderNotifications(data.notifications || []);
  }

  function stopAdminWhatsAppPolling() {
    if (state.adminWhatsAppTimer) {
      clearInterval(state.adminWhatsAppTimer);
      state.adminWhatsAppTimer = null;
    }
  }

  function setAdminWhatsAppConnectionMethod(method) {
    const useQr = method === 'qr';
    el.adminWaQrPanel.classList.toggle('hidden', !useQr);
    el.adminWaPhoneForm.classList.toggle('hidden', useQr);
    el.adminWaQrTab.className = useQr
      ? 'rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white'
      : 'rounded-lg px-3 py-2 text-sm font-semibold text-slate-700';
    el.adminWaPhoneTab.className = useQr
      ? 'rounded-lg px-3 py-2 text-sm font-semibold text-slate-700'
      : 'rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white';
    el.adminWaQrTab.setAttribute('aria-selected', String(useQr));
    el.adminWaPhoneTab.setAttribute('aria-selected', String(!useQr));
  }

  function openAdminWhatsAppDialog({ create = false } = {}) {
    el.adminWaDialogError.classList.add('hidden');
    el.adminWaDialogError.textContent = '';
    el.adminWaCodeResult.classList.add('hidden');
    el.adminWaCode.textContent = '';
    el.adminWaQr.classList.add('hidden');
    el.adminWaQrPlaceholder.classList.remove('hidden');
    el.adminWaCreateForm.classList.toggle('hidden', !create);
    el.adminWaQrTab.parentElement.classList.toggle('hidden', create);
    el.adminWaQrPanel.classList.toggle('hidden', create);
    el.adminWaPhoneForm.classList.toggle('hidden', true);
    if (!create) setAdminWhatsAppConnectionMethod('qr');
    if (!el.adminWaDialog.open) el.adminWaDialog.showModal();
  }

  function renderAdminWhatsApp() {
    const account = state.adminWhatsAppAccount;
    const metrics = state.adminWhatsAppMetrics;
    el.adminWaEmpty.classList.toggle('hidden', Boolean(account));
    el.adminWaDetails.classList.toggle('hidden', !account);
    el.adminWaCreate.classList.toggle('hidden', Boolean(account));
    if (!account) return;

    el.adminWaNumber.textContent = account.phone_number ? `+${account.phone_number}` : 'Not paired';
    el.adminWaStatus.textContent = account.status;
    el.adminWaSent.textContent = String(metrics?.messagesSent || 0);
    el.adminWaFailed.textContent = String(metrics?.messagesFailed || 0);
    el.adminWaNotifications.textContent =
      `${metrics?.notificationsSent || 0} sent / ${metrics?.notificationsFailed || 0} failed`;
    el.adminWaLastConnected.textContent = account.last_connected_at
      ? `Last connected ${new Date(account.last_connected_at).toLocaleString()}`
      : 'Not connected yet';
    el.adminWaConnect.disabled = account.status === 'connected';
    el.adminWaConnect.textContent = account.status === 'failed' ? 'Retry Connection' : 'Connect';
  }

  async function pollAdminWhatsAppQr(accountId) {
    stopAdminWhatsAppPolling();
    openAdminWhatsAppDialog();
    el.adminWaQrStatus.textContent = 'Waiting for QR code...';

    const poll = async () => {
      try {
        const data = await apiFetch(`/api/accounts/${accountId}/qr`);
        el.adminWaDialogError.classList.add('hidden');
        el.adminWaQrStatus.textContent =
          data.status === 'connected'
            ? 'Connected successfully.'
            : data.status === 'authenticated'
              ? 'Authenticated. Finishing connection...'
              : `Status: ${data.status || 'starting'}`;
        if (data.qrDataUrl) {
          el.adminWaQr.src = data.qrDataUrl;
          el.adminWaQr.classList.remove('hidden');
          el.adminWaQrPlaceholder.classList.add('hidden');
        } else {
          el.adminWaQr.classList.add('hidden');
          el.adminWaQrPlaceholder.classList.remove('hidden');
        }
        if (data.status === 'connected') {
          stopAdminWhatsAppPolling();
          el.adminWaDialog.close();
          showStatus('Admin WhatsApp number connected.');
          await loadAdminWhatsApp();
        } else if (data.status === 'failed') {
          stopAdminWhatsAppPolling();
          el.adminWaDialogError.textContent = data.error || 'WhatsApp failed to initialize. Close this dialog and retry.';
          el.adminWaDialogError.classList.remove('hidden');
        }
      } catch (error) {
        el.adminWaQrStatus.textContent = error.message;
      }
    };

    await poll();
    state.adminWhatsAppTimer = setInterval(poll, 3000);
  }

  async function loadAdminWhatsApp() {
    const data = await apiFetch('/api/admin/whatsapp-account');
    state.adminWhatsAppAccount = data.account;
    state.adminWhatsAppMetrics = data.metrics;
    renderAdminWhatsApp();
  }

  async function createAdminWhatsApp(label) {
    const data = await apiFetch('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({ label }),
    });
    const accountId = data.account.id;
    await loadAdminWhatsApp();
    await pollAdminWhatsAppQr(accountId);
  }

  async function requestAdminWhatsAppPairingCode(event) {
    event.preventDefault();
    const account = state.adminWhatsAppAccount;
    if (!account) return;
    el.adminWaRequestCode.disabled = true;
    el.adminWaDialogError.classList.add('hidden');
    try {
      const data = await apiFetch(`/api/accounts/${account.id}/pairing-code`, {
        method: 'POST',
        body: JSON.stringify({ phone_number: el.adminWaPhone.value.trim() }),
      });
      el.adminWaCode.textContent = data.pairingCode;
      el.adminWaCodeResult.classList.remove('hidden');
    } catch (error) {
      el.adminWaDialogError.textContent = error.message;
      el.adminWaDialogError.classList.remove('hidden');
    } finally {
      el.adminWaRequestCode.disabled = false;
    }
  }

  async function connectAdminWhatsApp() {
    const account = state.adminWhatsAppAccount;
    if (!account) return createAdminWhatsApp();
    if (account.status === 'failed') {
      await apiFetch(`/api/accounts/${account.id}/retry`, { method: 'POST' });
    }
    await pollAdminWhatsAppQr(account.id);
  }

  async function submitAdminWhatsAppCreate(event) {
    event.preventDefault();
    const label = el.adminWaName.value.trim();
    if (!label) return;
    el.adminWaCreateForm.querySelector('button[type="submit"]').disabled = true;
    el.adminWaDialogError.classList.add('hidden');
    try {
      await createAdminWhatsApp(label);
    } catch (error) {
      el.adminWaDialogError.textContent = error.message;
      el.adminWaDialogError.classList.remove('hidden');
      el.adminWaCreateForm.querySelector('button[type="submit"]').disabled = false;
    }
  }

  async function disconnectAdminWhatsApp() {
    const account = state.adminWhatsAppAccount;
    if (!account) return;
    if (!window.confirm('Disconnect and remove the dedicated admin WhatsApp number?')) return;
    await apiFetch(`/api/accounts/${account.id}`, { method: 'DELETE' });
    stopAdminWhatsAppPolling();
    showStatus('Admin WhatsApp number disconnected.');
    await loadAdminWhatsApp();
  }

  function renderInstances() {
    const query = (el.instanceSearch?.value || '').trim().toLowerCase();
    const filtered = query
      ? state.accounts.filter((a) =>
          [a.user_email, a.label, a.phone_number, a.status]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(query))
        )
      : state.accounts;

    el.accountsBody.replaceChildren();
    if (filtered.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'py-6 text-center text-sm text-slate-500';
      td.textContent = 'No WhatsApp instances found.';
      tr.appendChild(td);
      el.accountsBody.appendChild(tr);
      return;
    }

    for (const acc of filtered) {
      const tr = document.createElement('tr');

      const cEmail = document.createElement('td');
      cEmail.className = 'py-3 pr-4 font-medium text-slate-900';
      cEmail.textContent = acc.user_email;

      const cLabel = document.createElement('td');
      cLabel.className = 'py-3 pr-4';
      cLabel.textContent = acc.label;

      const cPhone = document.createElement('td');
      cPhone.className = 'py-3 pr-4 font-mono text-xs';
      cPhone.textContent = acc.phone_number ? `+${acc.phone_number}` : '-';

      const cKey = document.createElement('td');
      cKey.className = 'py-3 pr-4 font-mono text-xs text-slate-600';
      cKey.textContent = acc.api_key_preview || '-';

      const cStatus = document.createElement('td');
      cStatus.className = 'py-3 pr-4';
      cStatus.appendChild(statusBadge(acc.status));

      const cLast = document.createElement('td');
      cLast.className = 'py-3 pr-4 text-xs text-slate-500';
      cLast.textContent = acc.last_connected_at ? new Date(acc.last_connected_at).toLocaleString() : '-';

      const cActions = document.createElement('td');
      cActions.className = 'py-3 text-right';
      const btnWrap = document.createElement('div');
      btnWrap.className = 'inline-flex items-center gap-2';

      const revokeKeyBtn = document.createElement('button');
      revokeKeyBtn.type = 'button';
      revokeKeyBtn.className = 'px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 transition';
      revokeKeyBtn.textContent = 'Revoke Key';
      revokeKeyBtn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/admin/accounts/${acc.id}/revoke-key`, { method: 'POST' });
          showStatus(`API key revoked & rotated for "${acc.label}" (${acc.user_email}).`);
          await loadAll();
        } catch (err) {
          showStatus(err.message, 'error');
        }
      });

      const revokeNumBtn = document.createElement('button');
      revokeNumBtn.type = 'button';
      revokeNumBtn.className = 'px-2.5 py-1 rounded-lg border border-red-300 bg-red-50 text-red-800 text-xs font-semibold hover:bg-red-100 transition';
      revokeNumBtn.textContent = 'Revoke Number';
      revokeNumBtn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/admin/accounts/${acc.id}`, { method: 'DELETE' });
          showStatus(`WhatsApp instance "${acc.label}" revoked and disconnected.`);
          await loadAll();
        } catch (err) {
          showStatus(err.message, 'error');
        }
      });

      btnWrap.append(revokeKeyBtn, revokeNumBtn);
      cActions.appendChild(btnWrap);

      tr.append(cEmail, cLabel, cPhone, cKey, cStatus, cLast, cActions);
      el.accountsBody.appendChild(tr);
    }
  }

  async function loadAll() {
    const [overview, usersData, accountsData, plansData, paymentsData, paymentUsersData] = await Promise.all([
      apiFetch('/api/admin/overview'),
      apiFetch('/api/admin/users'),
      apiFetch('/api/admin/accounts'),
      apiFetch('/api/admin/plans'),
      apiFetch(`/api/admin/payments?limit=${state.paymentLimit}&offset=${state.paymentOffset}`),
      apiFetch(`/api/admin/payments/users?limit=${state.paymentUserLimit}&offset=${state.paymentUserOffset}`),
    ]);

    el.kpiUsers.textContent = String(overview.stats.totalUsers);
    el.kpiConnected.textContent = String(overview.stats.connectedAccounts);
    el.kpiSent.textContent = String(overview.stats.sentMessages);
    el.kpiSentToday.textContent = String(overview.stats.sentToday);
    el.kpiSent7Days.textContent = String(overview.stats.sentLast7Days);
    el.kpiSentMonth.textContent = String(overview.stats.sentLastMonth);
    el.kpiFailed.textContent = String(overview.stats.failedMessages);
    el.kpiLifetimePayments.textContent = formatKsh(overview.stats.lifetimePaymentsKsh);
    el.kpiMonthlyPayments.textContent = formatKsh(overview.stats.monthlyPaymentsKsh);
    el.kpiSuccessfulPayments.textContent = `${Number(overview.stats.successfulPayments).toLocaleString()} successful payments`;
    el.kpiPendingPayments.textContent = `${Number(overview.stats.pendingPayments).toLocaleString()} pending payments`;

    populateAdminCommunicationForms(usersData.users || [], paymentsData.payments || []);
    await loadAdminWhatsApp();

    state.plans = plansData.plans || [];
    renderPlanPricing();
    state.payments = paymentsData.payments || [];
    state.paymentTotal = Number(paymentsData.total || 0);
    renderPayments();
    state.paymentUsers = paymentUsersData.users || [];
    state.paymentUserTotal = Number(paymentUsersData.total || 0);
    renderPaymentUsers();

    // Render users + plan assignment
    el.usersBody.replaceChildren();
    for (const u of usersData.users) {
      const tr = document.createElement('tr');
      const cols = [
        u.email,
        u.role === 'super_admin' ? 'Super Admin' : `${u.account_type}${u.company_name ? ` (${u.company_name})` : ''}`,
        u.plan_name || '-',
        !u.plan_slug
          ? '-'
          : u.plan_slug === 'trial'
            ? 'Trial · 3 days'
            : u.billing_cycle === 'annual' ? 'Annual · 12 months' : 'Monthly · 30 days',
        `${u.connected_accounts || 0} / ${u.max_accounts || '-'}`,
        u.plan_expires_at ? new Date(u.plan_expires_at).toLocaleDateString() : '-',
      ];
      for (const text of cols) {
        const td = document.createElement('td');
        td.className = 'py-3 pr-4';
        td.textContent = text;
        tr.appendChild(td);
      }

      const actionTd = document.createElement('td');
      actionTd.className = 'py-3';
      if (u.role !== 'super_admin') {
        const wrap = document.createElement('div');
        wrap.className = 'flex flex-wrap items-center gap-2';
        const sel = document.createElement('select');
        sel.className = 'px-2.5 py-1 rounded-lg border border-slate-300 text-xs bg-white';
        for (const plan of state.plans) {
          const opt = document.createElement('option');
          opt.value = plan.slug;
          const audience = Number(plan.is_public) ? '' : ' · admin only';
          opt.textContent = plan.price_ksh === 0
            ? `${plan.name} · free${audience}`
            : `${plan.name} · Ksh ${Number(plan.price_ksh).toLocaleString()}/month${audience}`;
          opt.selected = u.plan_slug === plan.slug;
          sel.appendChild(opt);
        }
        const cycle = document.createElement('select');
        cycle.className = 'px-2.5 py-1 rounded-lg border border-slate-300 text-xs bg-white';
        for (const [value, label] of [['monthly', 'Monthly'], ['annual', 'Annual · 12 months']]) {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = label;
          cycle.appendChild(option);
        }
        cycle.value = u.billing_cycle || 'monthly';
        const selectedPlan = state.plans.find((plan) => plan.slug === sel.value);
        cycle.disabled = !selectedPlan || !Number(selectedPlan.supports_annual);
        if (cycle.disabled) cycle.value = 'monthly';
        sel.addEventListener('change', () => {
          const selected = state.plans.find((plan) => plan.slug === sel.value);
          cycle.disabled = !selected || !Number(selected.supports_annual);
          if (cycle.disabled) cycle.value = 'monthly';
        });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'px-3 py-1 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800';
        btn.textContent = 'Save';
        btn.addEventListener('click', async () => {
          try {
            await apiFetch(`/api/admin/users/${u.id}/plan`, {
              method: 'PATCH',
              body: JSON.stringify({ plan_slug: sel.value, billing_cycle: cycle.value }),
            });
            showStatus(`Updated ${u.email} to ${sel.value} plan (${cycle.value}).`);
            await loadAll();
          } catch (err) {
            showStatus(err.message, 'error');
          }
        });
        wrap.append(sel, cycle, btn);
        actionTd.appendChild(wrap);
      } else {
        actionTd.textContent = '—';
      }
      tr.appendChild(actionTd);
      el.usersBody.appendChild(tr);
    }

    state.accounts = accountsData.accounts || [];
    renderInstances();

    await loadActivity();
    await loadNotifications();
  }

  function setAdminDashboardView(view) {
    document.querySelectorAll('#admin-workspace-main > section').forEach((section) => {
      section.classList.toggle('hidden', section.id !== view);
    });
    document.querySelectorAll('a[href^="#"]').forEach((link) => {
      const active = link.getAttribute('href') === `#${view}`;
      link.classList.toggle('bg-slate-900', active);
      link.classList.toggle('text-white', active);
    });
  }

  document.querySelectorAll('a[href="#overview"], a[href="#clients"], a[href="#payments"], a[href="#instances"], a[href="#admin-whatsapp"], a[href="#activity"], a[href="#communications"], a[href="#notification-copies"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      const view = link.getAttribute('href').slice(1);
      setAdminDashboardView(view);
    });
  });

  function populateAdminCommunicationForms(users, payments) {
    el.messageUser.replaceChildren(new Option('Choose a customer', ''));
    for (const user of users) {
      el.messageUser.add(new Option(user.email, String(user.id)));
    }

    el.receiptReference.replaceChildren(new Option('Choose a payment receipt', ''));
    for (const payment of payments.filter((item) => item.status === 'successful')) {
      el.receiptReference.add(new Option(
        `${payment.user_email} - ${payment.reference} - ${formatKsh(payment.amount_ksh)}`,
        payment.reference
      ));
    }
  }

  const adminLogoutBtn = document.getElementById('admin-logout-btn');
  if (adminLogoutBtn) {
    adminLogoutBtn.addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
      localStorage.removeItem('wa_api_token');
      window.location.href = '/';
    });
  }

  if (el.instanceSearch) {
    el.instanceSearch.addEventListener('input', renderInstances);
  }
  el.paymentsPrev.addEventListener('click', () => {
    state.paymentOffset = Math.max(0, state.paymentOffset - state.paymentLimit);
    loadAll().catch((e) => showStatus(e.message, 'error'));
  });
  el.paymentsNext.addEventListener('click', () => {
    state.paymentOffset += state.paymentLimit;
    loadAll().catch((e) => showStatus(e.message, 'error'));
  });
  el.paymentUsersPrev.addEventListener('click', () => {
    state.paymentUserOffset = Math.max(0, state.paymentUserOffset - state.paymentUserLimit);
    loadAll().catch((e) => showStatus(e.message, 'error'));
  });
  el.paymentUsersNext.addEventListener('click', () => {
    state.paymentUserOffset += state.paymentUserLimit;
    loadAll().catch((e) => showStatus(e.message, 'error'));
  });
  el.activityApplyFilters.addEventListener('click', () => {
    state.activityFilterAction = el.activityActionFilter.value.trim();
    state.activityFilterUser = el.activityUserFilter.value.trim();
    state.activityOffset = 0;
    loadActivity().catch((e) => showStatus(e.message, 'error'));
  });
  el.activityClearFilters.addEventListener('click', () => {
    el.activityActionFilter.value = '';
    el.activityUserFilter.value = '';
    state.activityFilterAction = '';
    state.activityFilterUser = '';
    state.activityOffset = 0;
    loadActivity().catch((e) => showStatus(e.message, 'error'));
  });
  el.activityPrev.addEventListener('click', () => {
    state.activityOffset = Math.max(0, state.activityOffset - state.activityLimit);
    loadActivity().catch((e) => showStatus(e.message, 'error'));
  });
  el.activityNext.addEventListener('click', () => {
    state.activityOffset += state.activityLimit;
    loadActivity().catch((e) => showStatus(e.message, 'error'));
  });
  el.notificationsPrev.addEventListener('click', () => {
    state.notificationOffset = Math.max(0, state.notificationOffset - state.notificationLimit);
    loadNotifications().catch((e) => showStatus(e.message, 'error'));
  });
  el.notificationsNext.addEventListener('click', () => {
    state.notificationOffset += state.notificationLimit;
    loadNotifications().catch((e) => showStatus(e.message, 'error'));
  });
  el.adminWaCreate.addEventListener('click', () => openAdminWhatsAppDialog({ create: true }));
  el.adminWaConnect.addEventListener('click', () => {
    connectAdminWhatsApp().catch((e) => showStatus(e.message, 'error'));
  });
  el.adminWaDisconnect.addEventListener('click', () => {
    disconnectAdminWhatsApp().catch((e) => showStatus(e.message, 'error'));
  });
  el.adminWaDialogClose.addEventListener('click', () => el.adminWaDialog.close());
  el.adminWaQrTab.addEventListener('click', () => setAdminWhatsAppConnectionMethod('qr'));
  el.adminWaPhoneTab.addEventListener('click', () => setAdminWhatsAppConnectionMethod('phone'));
  el.adminWaPhoneForm.addEventListener('submit', requestAdminWhatsAppPairingCode);
  el.adminWaCreateForm.addEventListener('submit', submitAdminWhatsAppCreate);
  el.sendMessageForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const recipient = el.messageRecipient.value.trim();
    const customer = el.messageUser.selectedOptions[0]?.textContent || '';
    appendMessageTerminal(
      `Sending message${recipient ? ` to ${recipient}` : ` to ${customer || 'selected customer'}`}...`,
      'warning'
    );
    try {
      const data = await apiFetch('/api/admin/notifications/send', {
        method: 'POST',
        body: JSON.stringify({
          user_id: Number(el.messageUser.value) || null,
          recipient: el.messageRecipient.value.trim(),
          message: el.messageText.value.trim(),
        }),
      });
      if (data.sent === false) {
        appendMessageTerminal(`FAILED${recipient ? ` -> ${recipient}` : ''}: ${data.error || 'Message could not be sent.'}`, 'error');
        showStatus(data.error || 'Message could not be sent.', 'error');
      } else {
        appendMessageTerminal(`SENT${recipient ? ` -> ${recipient}` : ` -> ${customer || 'customer'}`}`, 'success');
        showStatus('WhatsApp message sent.');
      }
      el.messageText.value = '';
      await loadNotifications();
    } catch (error) {
      appendMessageTerminal(`ERROR${recipient ? ` -> ${recipient}` : ''}: ${error.message}`, 'error');
      showStatus(error.message, 'error');
    }
  });
  el.resendReceiptForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const reference = el.receiptReference.value;
    if (!reference) return;
    const paymentLabel = el.receiptReference.selectedOptions[0]?.textContent || reference;
    appendMessageTerminal(`Resending receipt ${reference} (${paymentLabel})...`, 'warning');
    try {
      await apiFetch(`/api/admin/payments/${encodeURIComponent(reference)}/resend-receipt`, {
        method: 'POST',
      });
      appendMessageTerminal(`RECEIPT SENT -> ${reference}`, 'success');
      showStatus('Payment receipt resent.');
      await loadNotifications();
    } catch (error) {
      appendMessageTerminal(`RECEIPT FAILED -> ${reference}: ${error.message}`, 'error');
      showStatus(error.message, 'error');
    }
  });
  el.messageTerminalClear.addEventListener('click', () => {
    el.messageTerminal.replaceChildren();
    const placeholder = document.createElement('p');
    placeholder.className = 'text-slate-500';
    placeholder.textContent = 'Waiting for message activity...';
    el.messageTerminal.appendChild(placeholder);
  });
  el.adminWaDialog.addEventListener('close', stopAdminWhatsAppPolling);
  el.refreshBtn.addEventListener('click', () => loadAll().catch((e) => showStatus(e.message, 'error')));
  setAdminDashboardView('overview');
  loadAll().catch((e) => showStatus(e.message, 'error'));
})();
