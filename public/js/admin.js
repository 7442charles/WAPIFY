(() => {
  const state = {
    accounts: [],
  };

  const el = {
    status: document.getElementById('admin-status'),
    refreshBtn: document.getElementById('refresh-admin-btn'),
    instanceSearch: document.getElementById('instance-search'),
    kpiUsers: document.getElementById('kpi-users'),
    kpiConnected: document.getElementById('kpi-connected'),
    kpiSent: document.getElementById('kpi-sent'),
    kpiFailed: document.getElementById('kpi-failed'),
    usersBody: document.getElementById('admin-users-body'),
    accountsBody: document.getElementById('admin-accounts-body'),
    activityBody: document.getElementById('admin-activity-body'),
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
    const [overview, usersData, accountsData] = await Promise.all([
      apiFetch('/api/admin/overview'),
      apiFetch('/api/admin/users'),
      apiFetch('/api/admin/accounts'),
    ]);

    el.kpiUsers.textContent = String(overview.stats.totalUsers);
    el.kpiConnected.textContent = String(overview.stats.connectedAccounts);
    el.kpiSent.textContent = String(overview.stats.sentMessages);
    el.kpiFailed.textContent = String(overview.stats.failedMessages);

    // Render users + plan assignment
    el.usersBody.replaceChildren();
    for (const u of usersData.users) {
      const tr = document.createElement('tr');
      const cols = [
        u.email,
        u.role === 'super_admin' ? 'Super Admin' : `${u.account_type}${u.company_name ? ` (${u.company_name})` : ''}`,
        u.plan_name || '-',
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
        wrap.className = 'flex items-center gap-2';
        const sel = document.createElement('select');
        sel.className = 'px-2.5 py-1 rounded-lg border border-slate-300 text-xs bg-white';
        for (const slug of ['trial', 'basic', 'standard', 'enterprise']) {
          const opt = document.createElement('option');
          opt.value = slug;
          opt.textContent = slug;
          opt.selected = u.plan_slug === slug;
          sel.appendChild(opt);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'px-3 py-1 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800';
        btn.textContent = 'Save';
        btn.addEventListener('click', async () => {
          try {
            await apiFetch(`/api/admin/users/${u.id}/plan`, {
              method: 'PATCH',
              body: JSON.stringify({ plan_slug: sel.value }),
            });
            showStatus(`Updated ${u.email} to ${sel.value} plan.`);
            await loadAll();
          } catch (err) {
            showStatus(err.message, 'error');
          }
        });
        wrap.append(sel, btn);
        actionTd.appendChild(wrap);
      } else {
        actionTd.textContent = '—';
      }
      tr.appendChild(actionTd);
      el.usersBody.appendChild(tr);
    }

    state.accounts = accountsData.accounts || [];
    renderInstances();

    // Render activity logs
    el.activityBody.replaceChildren();
    for (const row of overview.recentActivity) {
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
  el.refreshBtn.addEventListener('click', () => loadAll().catch((e) => showStatus(e.message, 'error')));
  loadAll().catch((e) => showStatus(e.message, 'error'));
})();
