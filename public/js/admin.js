(() => {
  const el = {
    status: document.getElementById('admin-status'),
    refreshBtn: document.getElementById('refresh-admin-btn'),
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
        td.className = 'py-2.5 pr-4';
        td.textContent = text;
        tr.appendChild(td);
      }

      const actionTd = document.createElement('td');
      actionTd.className = 'py-2.5';
      if (u.role !== 'super_admin') {
        const wrap = document.createElement('div');
        wrap.className = 'flex items-center gap-2';
        const sel = document.createElement('select');
        sel.className = 'px-2 py-1 rounded border border-slate-300 text-xs bg-white';
        for (const slug of ['trial', 'basic', 'standard', 'enterprise']) {
          const opt = document.createElement('option');
          opt.value = slug;
          opt.textContent = slug;
          opt.selected = u.plan_slug === slug;
          sel.appendChild(opt);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'px-2.5 py-1 rounded bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800';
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

    // Render all WhatsApp instances
    el.accountsBody.replaceChildren();
    for (const acc of accountsData.accounts) {
      const tr = document.createElement('tr');
      const cols = [
        acc.user_email,
        acc.label,
        acc.phone_number ? `+${acc.phone_number}` : '-',
        acc.status,
        acc.last_connected_at ? new Date(acc.last_connected_at).toLocaleString() : '-',
      ];
      for (const text of cols) {
        const td = document.createElement('td');
        td.className = 'py-2.5 pr-4';
        td.textContent = text;
        tr.appendChild(td);
      }
      el.accountsBody.appendChild(tr);
    }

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
        td.className = 'py-2.5 pr-4';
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

  el.refreshBtn.addEventListener('click', () => loadAll().catch((e) => showStatus(e.message, 'error')));
  loadAll().catch((e) => showStatus(e.message, 'error'));
})();
