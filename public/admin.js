(() => {
  const $ = (id) => document.getElementById(id);
  const els = {
    webhookPill: $('webhookPill'),
    logoutBtn: $('logoutBtn'),
    statRevenue: $('statRevenue'),
    statPaid: $('statPaid'),
    statOpen: $('statOpen'),
    statEvents: $('statEvents'),
    mTitle: $('mTitle'),
    mEmail: $('mEmail'),
    mSource: $('mSource'),
    mFiatAmt: $('mFiatAmt'),
    mFiatCur: $('mFiatCur'),
    mUsdtAmt: $('mUsdtAmt'),
    mStatus: $('mStatus'),
    mKey: $('mKey'),
    mTx: $('mTx'),
    createBtn: $('createBtn'),
    createMsg: $('createMsg'),
    pName: $('pName'),
    pOwner: $('pOwner'),
    pEmail: $('pEmail'),
    pTaxId: $('pTaxId'),
    pTaxRate: $('pTaxRate'),
    pRcpPrefix: $('pRcpPrefix'),
    pInvPrefix: $('pInvPrefix'),
    pAddress: $('pAddress'),
    pFooter: $('pFooter'),
    saveProfileBtn: $('saveProfileBtn'),
    profileMsg: $('profileMsg'),
    searchInput: $('searchInput'),
    statusFilter: $('statusFilter'),
    refreshBtn: $('refreshBtn'),
    invoicesBody: $('invoicesBody'),
    eventsBody: $('eventsBody'),
    authModal: $('authModal'),
    authForm: $('authForm'),
    authKeyInput: $('authKeyInput'),
    authSubmitBtn: $('authSubmitBtn'),
    authError: $('authError'),
    toast: $('toast'),
  };

  let authLocked = false;
  let profileLoaded = false;
  let toastTimer = null;

  function toast(text) {
    els.toast.textContent = text;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 1800);
  }

  function showMsg(el, text, type = 'ok') {
    el.className = `msg ${type}`;
    el.textContent = text;
  }

  function showAuth(msg = '') {
    authLocked = true;
    els.authModal.classList.remove('hidden');
    if (msg) showMsg(els.authError, msg, 'error');
    else els.authError.classList.add('hidden');
    setTimeout(() => els.authKeyInput.focus(), 50);
  }

  function hideAuth() {
    authLocked = false;
    els.authModal.classList.add('hidden');
    els.authKeyInput.value = '';
    els.authError.classList.add('hidden');
    els.logoutBtn.classList.remove('hidden');
  }

  async function api(path, options = {}) {
    const res = await fetch(`/admin/api${path}`, {
      ...options,
      credentials: 'same-origin',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      showAuth();
      throw new Error(data.message || 'Sign in required.');
    }
    if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
    return data;
  }

  function renderInvoices(list) {
    els.invoicesBody.replaceChildren();
    if (!list.length) {
      els.invoicesBody.innerHTML = '<tr><td colspan="7" class="empty">No invoices or receipts recorded yet.</td></tr>';
      return;
    }
    for (const r of list) {
      const tr = document.createElement('tr');
      const tdDoc = document.createElement('td');
      const code = document.createElement('code');
      code.textContent = r.receiptNumber || r.invoiceNumber;
      tdDoc.appendChild(code);

      const tdS = document.createElement('td');
      const badge = document.createElement('span');
      const isPaid = r.status === 'paid' || r.status === 'paid_late';
      badge.className = isPaid ? 'save-badge' : r.status === 'pending' ? 'save-badge badge-pending' : 'save-badge badge-closed';
      badge.textContent = r.status.replace('_', ' ');
      tdS.appendChild(badge);

      const tdProd = document.createElement('td');
      tdProd.textContent = r.productTitle;

      const tdBuyer = document.createElement('td');
      tdBuyer.textContent = r.buyerEmail || '—';

      const tdAmt = document.createElement('td');
      tdAmt.textContent = r.fiatAmount && r.fiatCurrency
        ? `${r.fiatAmount} ${r.fiatCurrency}${r.expectedAmount ? ` (${r.expectedAmount} USDT)` : ''}`
        : (r.expectedAmount ? `${r.expectedAmount} USDT` : '—');

      const tdSrc = document.createElement('td');
      tdSrc.textContent = `${r.source}${r.network ? ` · ${r.network}` : ''}`;

      const tdAct = document.createElement('td');
      const wrap = document.createElement('div');
      wrap.className = 'actions';

      const view = document.createElement('a');
      view.className = 'inline-action';
      view.href = r.htmlUrl;
      view.target = '_blank';
      view.rel = 'noopener noreferrer';
      view.textContent = 'View';

      const pdf = document.createElement('a');
      pdf.className = 'inline-action';
      pdf.href = r.pdfUrl;
      pdf.textContent = 'PDF';

      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'inline-action';
      copy.textContent = 'Copy link';
      copy.onclick = async () => {
        await navigator.clipboard.writeText(r.shareUrl);
        toast('Copied signed receipt link');
      };

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'text-danger';
      del.textContent = 'Delete';
      del.onclick = async () => {
        await api(`/invoices/${encodeURIComponent(r.invoiceId)}`, { method: 'DELETE' });
        refresh();
      };

      wrap.append(view, pdf, copy, del);
      tdAct.appendChild(wrap);
      tr.append(tdDoc, tdS, tdProd, tdBuyer, tdAmt, tdSrc, tdAct);
      els.invoicesBody.appendChild(tr);
    }
  }

  function renderEvents(events) {
    els.eventsBody.replaceChildren();
    if (!events.length) {
      els.eventsBody.innerHTML = '<tr><td colspan="4" class="empty">No events yet.</td></tr>';
      return;
    }
    for (const ev of events) {
      const tr = document.createElement('tr');
      const tdT = document.createElement('td');
      tdT.textContent = new Date(ev.receivedAt).toLocaleString();
      const tdSrc = document.createElement('td');
      tdSrc.textContent = ev.source;
      const tdType = document.createElement('td');
      const c = document.createElement('code');
      c.textContent = ev.eventType;
      tdType.appendChild(c);
      const tdSum = document.createElement('td');
      tdSum.textContent = ev.summary || ev.invoiceId || '—';
      tr.append(tdT, tdSrc, tdType, tdSum);
      els.eventsBody.appendChild(tr);
    }
  }

  async function refresh() {
    try {
      const qs = new URLSearchParams();
      if (els.statusFilter.value) qs.set('status', els.statusFilter.value);
      if (els.searchInput.value.trim()) qs.set('search', els.searchInput.value.trim());

      const [ov, inv] = await Promise.all([
        api('/overview'),
        api(`/invoices?${qs.toString()}`),
      ]);
      els.statRevenue.textContent = ov.stats.totalUsdtRevenue;
      els.statPaid.textContent = ov.stats.paidReceipts;
      els.statOpen.textContent = ov.stats.openInvoices;
      els.statEvents.textContent = ov.stats.totalEvents;
      els.webhookPill.textContent = ov.webhookConfigured ? 'Webhook active' : 'Webhook unset';
      els.webhookPill.className = ov.webhookConfigured ? 'save-badge' : 'save-badge badge-pending';

      if (!profileLoaded && ov.profile) {
        profileLoaded = true;
        els.pName.value = ov.profile.businessName || '';
        els.pOwner.value = ov.profile.ownerName || '';
        els.pEmail.value = ov.profile.supportEmail || '';
        els.pTaxId.value = ov.profile.taxId || '';
        els.pTaxRate.value = ov.profile.taxRatePercent ?? 0;
        els.pRcpPrefix.value = ov.profile.receiptPrefix || 'RCP';
        els.pInvPrefix.value = ov.profile.invoicePrefix || 'INV';
        els.pAddress.value = ov.profile.address || '';
        els.pFooter.value = ov.profile.footerNote || '';
      }

      renderInvoices(inv.invoices || []);
      renderEvents(ov.recentEvents || []);
    } catch {}
  }

  els.createBtn.addEventListener('click', async () => {
    try {
      const data = await api('/invoices', {
        method: 'POST',
        body: JSON.stringify({
          productTitle: els.mTitle.value.trim(),
          buyerEmail: els.mEmail.value.trim() || undefined,
          source: els.mSource.value,
          fiatAmount: els.mFiatAmt.value.trim() || undefined,
          fiatCurrency: els.mFiatCur.value.trim() || undefined,
          expectedAmount: els.mUsdtAmt.value.trim() || undefined,
          status: els.mStatus.value,
          licenseKey: els.mKey.value.trim() || undefined,
          txHash: els.mTx.value.trim() || undefined,
        }),
      });
      els.mEmail.value = '';
      els.mKey.value = '';
      els.mTx.value = '';
      showMsg(els.createMsg, `Generated ${data.invoice.receiptNumber || data.invoice.invoiceNumber}`, 'ok');
      refresh();
    } catch (err) {
      showMsg(els.createMsg, err.message, 'error');
    }
  });

  els.saveProfileBtn.addEventListener('click', async () => {
    try {
      await api('/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          businessName: els.pName.value.trim(),
          ownerName: els.pOwner.value.trim(),
          supportEmail: els.pEmail.value.trim() || null,
          taxId: els.pTaxId.value.trim() || null,
          taxRatePercent: Number(els.pTaxRate.value) || 0,
          receiptPrefix: els.pRcpPrefix.value.trim() || 'RCP',
          invoicePrefix: els.pInvPrefix.value.trim() || 'INV',
          address: els.pAddress.value.trim() || null,
          footerNote: els.pFooter.value.trim(),
        }),
      });
      showMsg(els.profileMsg, 'Business profile saved.', 'ok');
    } catch (err) {
      showMsg(els.profileMsg, err.message, 'error');
    }
  });

  els.authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.authSubmitBtn.disabled = true;
    try {
      const res = await fetch('/admin/auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: els.authKeyInput.value.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Invalid API key.');
      hideAuth();
      await refresh();
      toast('Unlocked');
    } catch (err) {
      showMsg(els.authError, err.message, 'error');
    } finally {
      els.authSubmitBtn.disabled = false;
    }
  });

  els.logoutBtn.addEventListener('click', async () => {
    await fetch('/admin/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    els.logoutBtn.classList.add('hidden');
    showAuth();
  });

  els.searchInput.addEventListener('input', refresh);
  els.statusFilter.addEventListener('change', refresh);
  els.refreshBtn.addEventListener('click', refresh);

  refresh();
  setInterval(() => { if (!authLocked) refresh(); }, 8000);
})();
