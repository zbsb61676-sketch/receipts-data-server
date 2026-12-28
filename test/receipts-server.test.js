import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { createRepositories } from '../src/db/repositories.js';

describe('standalone receipts-data-server', () => {
  it('verifies HMAC webhooks, numbers receipts sequentially, gates public receipts by token, generates real PDFs, exports safe CSV/JSON, and enforces proxy auth', async () => {
    const config = loadConfig({
      DATA_ADMIN_API_KEY: 'test-data-admin-key',
      RECEIPT_LINK_SECRET: 'test-receipt-secret-123456',
      PAYMENT_WEBHOOK_SECRET: 'test-wh-secret-987654',
      DATABASE_PATH: ':memory:',
      NODE_ENV: 'test',
    });
    const db = await openDatabase(':memory:');
    const repos = createRepositories(db);
    const app = createApp({ config, repos });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      // 1. Public health
      const health = await (await fetch(`${base}/health`)).json();
      assert.equal(health.status, 'ok');
      assert.equal(health.webhookConfigured, true);

      // 2. Forged webhook rejected (401)
      const payload = JSON.stringify({
        id: 'wh_rcp_001',
        event: 'invoice.paid',
        createdAt: new Date().toISOString(),
        data: {
          invoiceId: 'inv_rcp_001',
          network: 'APTOS',
          expectedAmount: '5.3401',
          fiatCurrency: 'INR',
          fiatAmount: '499.00',
          exchangeRate: '93.43',
          txHash: '0x' + 'a'.repeat(64),
          recipientAddress: '0x' + 'b'.repeat(64),
          metadata: { paymentLinkSlug: 'instagrab-pro', buyerEmail: 'buyer@example.com' },
          delivery: { type: 'keys', unlocked: true, content: 'IGPRO-ABCD-EFGH-1234' },
        },
      });
      const ts = String(Math.floor(Date.now() / 1000));
      const badWh = await fetch(`${base}/webhooks/usdt-pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Webhook-Timestamp': ts, 'X-Webhook-Signature': 'sha256=' + '0'.repeat(64) },
        body: payload,
      });
      assert.equal(badWh.status, 401);

      // 3. Valid HMAC webhook creates sequential INV + RCP and masks license key
      const sig = 'sha256=' + crypto.createHmac('sha256', config.paymentWebhookSecret).update(`${ts}.${payload}`, 'utf8').digest('hex');
      const whRes = await fetch(`${base}/webhooks/usdt-pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Webhook-Id': 'wh_rcp_001', 'X-Webhook-Timestamp': ts, 'X-Webhook-Signature': sig },
        body: payload,
      });
      assert.equal(whRes.status, 200);
      const whBody = await whRes.json();
      assert.match(whBody.receiptNumber, /^RCP-\d{4}-00001$/);
      assert.ok(whBody.receiptUrl.includes('token='));

      // Replay deduplicated
      const whDup = await (await fetch(`${base}/webhooks/usdt-pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Webhook-Id': 'wh_rcp_001', 'X-Webhook-Timestamp': ts, 'X-Webhook-Signature': sig },
        body: payload,
      })).json();
      assert.equal(whDup.duplicate, true);

      // Key stored masked (never plaintext)
      const stored = await repos.invoices.getByInvoiceId('inv_rcp_001');
      assert.equal(stored.license_key_masked, 'IGPR-****-****-1234');

      // 4. Remote access without token is blocked (403); with token returns HTML & valid PDF (%PDF-)
      const noTok = await fetch(`${base}/receipts/${whBody.receiptNumber}`, { headers: { 'X-Forwarded-For': '203.0.113.5' } });
      assert.equal(noTok.status, 403);

      const tok = new URL(whBody.receiptUrl).searchParams.get('token');
      const htmlRes = await fetch(`${base}/receipts/${whBody.receiptNumber}?token=${encodeURIComponent(tok)}`, {
        headers: { 'X-Forwarded-For': '203.0.113.5' },
      });
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('buyer@example.com'));
      assert.ok(html.includes('IGPR-****-****-1234'));

      const pdfRes = await fetch(`${base}/receipts/${whBody.receiptNumber}/pdf?token=${encodeURIComponent(tok)}`, {
        headers: { 'X-Forwarded-For': '203.0.113.5' },
      });
      assert.equal(pdfRes.status, 200);
      assert.match(pdfRes.headers.get('content-type'), /application\/pdf/);
      const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
      assert.equal(pdfBytes.subarray(0, 5).toString('utf8'), '%PDF-');

      // 5. Proxy auth blocks unauth /admin/api, allows session cookie from /admin/auth
      const unauthAdmin = await fetch(`${base}/admin/api/overview`, { headers: { 'X-Forwarded-For': '203.0.113.5' } });
      assert.equal(unauthAdmin.status, 401);

      const loginRes = await fetch(`${base}/admin/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: config.adminApiKey }),
      });
      assert.equal(loginRes.status, 200);
      const cookie = loginRes.headers.get('set-cookie').split(';')[0];

      const ov = await (await fetch(`${base}/admin/api/overview`, {
        headers: { 'X-Forwarded-For': '203.0.113.5', Cookie: cookie },
      })).json();
      assert.equal(ov.stats.paidReceipts, 1);

      // 6. Manual receipt with CSV formula payload neutralizes on export
      const manRes = await fetch(`${base}/admin/api/invoices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ productTitle: '=HYPERLINK("http://evil")', source: 'zapupi', fiatAmount: '499', fiatCurrency: 'INR', status: 'paid' }),
      });
      assert.equal(manRes.status, 201);
      const manBody = await manRes.json();
      assert.match(manBody.invoice.receiptNumber, /^RCP-\d{4}-00002$/);

      const csv = await (await fetch(`${base}/admin/api/export/invoices.csv`, { headers: { Cookie: cookie } })).text();
      assert.ok(csv.includes('"\'=HYPERLINK(""http://evil"")"'));

      const backup = await (await fetch(`${base}/admin/api/export/backup.json`, { headers: { Cookie: cookie } })).json();
      assert.equal(backup.invoices.length, 2);
      assert.equal(backup.events.length, 2);
    } finally {
      server.close();
      await db.close();
    }
  });
});
