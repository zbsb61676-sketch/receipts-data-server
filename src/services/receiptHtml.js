import { escapeHtml } from '../utils/crypto.js';

function computeBreakdown(doc) {
  const totalNum = Number(doc.fiat_amount ?? doc.expected_amount ?? 0);
  const currency = doc.fiat_amount != null && doc.fiat_currency ? doc.fiat_currency : 'USDT';
  const taxRate = Number(doc.tax_rate_percent || 0);
  if (taxRate > 0 && Number.isFinite(totalNum)) {
    const subtotal = totalNum / (1 + taxRate / 100);
    const tax = totalNum - subtotal;
    return { currency, subtotal, tax, taxRate, total: totalNum };
  }
  return { currency, subtotal: totalNum, tax: 0, taxRate: 0, total: totalNum };
}

function fmtMoney(amount, currency) {
  const n = Number(amount || 0);
  if (currency === 'USDT') return `${n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') || '0'} USDT`;
  return `${n.toFixed(currency === 'JPY' ? 0 : 2)} ${currency}`;
}

export function renderReceiptHtml(record, profile, pdfUrl) {
  const e = escapeHtml;
  const docNo = record.receipt_number || record.invoice_number;
  const isPaid = record.status === 'paid' || record.status === 'paid_late';
  const docLabel = isPaid ? 'Payment Receipt' : 'Invoice';
  const money = computeBreakdown(record);
  const pillClass = isPaid ? 'pill paid' : 'pill pending';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${e(docLabel)} ${e(docNo)} — ${e(profile.business_name)}</title>
  <link rel="stylesheet" href="/static/receipt.css" />
</head>
<body>
  <div class="toolbar no-print">
    <a class="btn-secondary" href="${e(pdfUrl)}">Download PDF</a>
    <button type="button" class="btn-primary" id="printBtn">Print Receipt</button>
  </div>

  <article class="sheet">
    <header class="head">
      <div>
        <h1 class="brand">${e(profile.business_name)}</h1>
        ${profile.owner_name ? `<p class="muted">${e(profile.owner_name)}</p>` : ''}
        ${profile.address ? `<p class="muted">${e(profile.address)}</p>` : ''}
        ${profile.support_email ? `<p class="muted">${e(profile.support_email)}</p>` : ''}
        ${profile.tax_id ? `<p class="muted">Tax ID: ${e(profile.tax_id)}</p>` : ''}
      </div>
      <div class="head-right">
        <span class="doc-type">${e(docLabel)}</span>
        <div class="doc-no">${e(docNo)}</div>
        <span class="${pillClass}">${e(record.status.replace('_', ' ').toUpperCase())}</span>
      </div>
    </header>

    <section class="meta">
      <div>
        <span class="label">Billed to</span>
        <p class="val">${e(record.buyer_email || 'Customer')}</p>
        ${record.external_order_id ? `<p class="muted">Order ID: ${e(record.external_order_id)}</p>` : ''}
      </div>
      <div class="meta-right">
        <span class="label">Details</span>
        <p class="val-sm">Invoice ref: <code>${e(record.invoice_id)}</code></p>
        <p class="val-sm">Issued: ${e(new Date(record.created_at).toISOString().slice(0, 19).replace('T', ' '))} UTC</p>
        ${record.paid_at ? `<p class="val-sm">Paid: ${e(new Date(record.paid_at).toISOString().slice(0, 19).replace('T', ' '))} UTC</p>` : ''}
        ${record.network ? `<p class="val-sm">Method: ${e(record.source)} (${e(record.network)})</p>` : ''}
      </div>
    </section>

    <table class="items">
      <thead>
        <tr>
          <th>Description</th>
          <th class="center">Qty</th>
          <th class="right">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <strong>${e(record.product_title)}</strong>
            ${record.product_slug || record.license_key_masked ? `<div class="muted">${e([record.product_slug ? `SKU: ${record.product_slug}` : '', record.license_key_masked ? `Key: ${record.license_key_masked}` : ''].filter(Boolean).join(' • '))}</div>` : ''}
          </td>
          <td class="center">1</td>
          <td class="right">${e(fmtMoney(money.subtotal, money.currency))}</td>
        </tr>
      </tbody>
    </table>

    <div class="totals">
      ${money.taxRate > 0 ? `
        <div class="t-row"><span>Subtotal</span><span>${e(fmtMoney(money.subtotal, money.currency))}</span></div>
        <div class="t-row"><span>Tax (${e(money.taxRate)}%)</span><span>${e(fmtMoney(money.tax, money.currency))}</span></div>
      ` : ''}
      <div class="t-row grand">
        <span>${isPaid ? 'Total paid' : 'Total due'}</span>
        <span>${e(fmtMoney(money.total, money.currency))}</span>
      </div>
      ${record.expected_amount && money.currency !== 'USDT' ? `
        <p class="fx-note">Settled on-chain: ${e(record.expected_amount)} USDT${record.exchange_rate ? ` (1 USDT = ${e(record.exchange_rate)} ${e(money.currency)})` : ''}</p>
      ` : ''}
    </div>

    ${record.tx_hash ? `
      <section class="chain">
        <span class="label">Blockchain verification</span>
        <p><strong>TxHash:</strong> <code>${e(record.tx_hash)}</code></p>
        ${record.recipient_address ? `<p><strong>To:</strong> <code>${e(record.recipient_address)}</code></p>` : ''}
      </section>
    ` : ''}

    ${record.notes ? `<p class="notes"><strong>Notes:</strong> ${e(record.notes)}</p>` : ''}

    <footer class="foot">${e(profile.footer_note)}</footer>
  </article>

  <script src="/static/receipt.js"></script>
</body>
</html>`;
}
