import { Router } from 'express';
import { maskLicenseKey, signReceiptToken, verifyWebhookSignature } from '../utils/crypto.js';

export function createWebhooksRouter({ repos, config }) {
  const router = Router();

  function receiptUrlFor(req, docNo) {
    if (!docNo) return null;
    const base = config.publicBaseUrl || `${req.protocol}://${req.get('host')}`;
    const token = signReceiptToken(config.receiptLinkSecret, docNo);
    return `${base}/receipts/${encodeURIComponent(docNo)}?token=${encodeURIComponent(token)}`;
  }

  router.post('/usdt-pay', async (req, res, next) => {
    try {
      if (!config.paymentWebhookSecret) {
        return res.status(503).json({ error: 'WEBHOOK_NOT_CONFIGURED', message: 'PAYMENT_WEBHOOK_SECRET missing.' });
      }
      const ts = req.get('x-webhook-timestamp') || '';
      const sig = req.get('x-webhook-signature') || '';
      const raw = req.rawBody || '';
      if (!verifyWebhookSignature(config.paymentWebhookSecret, ts, raw, sig)) {
        return res.status(401).json({ error: 'INVALID_SIGNATURE', message: 'Webhook signature check failed.' });
      }

      const deliveryId = req.get('x-webhook-id') || req.body?.id || null;
      if (deliveryId && (await repos.events.hasDelivery(deliveryId))) {
        return res.json({ ok: true, duplicate: true });
      }

      const eventType = String(req.body?.event || req.get('x-webhook-event') || 'unknown');
      const d = req.body?.data || {};
      const invoiceId = String(d.invoiceId || '').trim();
      if (!invoiceId) {
        return res.status(400).json({ error: 'MISSING_INVOICE_ID', message: 'data.invoiceId is required.' });
      }

      const status = eventType === 'invoice.paid' ? 'paid'
        : eventType === 'invoice.paid_late' ? 'paid_late'
        : eventType === 'invoice.confirming' ? 'confirming'
        : eventType === 'invoice.expired' ? 'expired'
        : eventType === 'invoice.cancelled' ? 'cancelled'
        : (d.status || 'pending');

      const rawKey = d.delivery?.type === 'keys' && d.delivery?.content ? d.delivery.content : null;
      const saved = await repos.invoices.upsertFromOrder({
        invoice_id: invoiceId,
        external_order_id: d.externalOrderId || null,
        source: 'usdt-pay',
        product_slug: d.metadata?.paymentLinkSlug || null,
        product_title: d.metadata?.productTitle || d.metadata?.paymentLinkSlug || 'USDT Order',
        buyer_email: d.metadata?.buyerEmail || null,
        network: d.network || null,
        expected_amount: d.expectedAmount || null,
        base_amount: d.baseAmount || null,
        fiat_currency: d.fiatCurrency || null,
        fiat_amount: d.fiatAmount ?? null,
        exchange_rate: d.exchangeRate ?? null,
        status,
        tx_hash: d.txHash || null,
        sender_address: d.senderAddress || null,
        recipient_address: d.recipientAddress || null,
        license_key_masked: rawKey ? maskLicenseKey(rawKey) : null,
        paid_at: d.paidAt || null,
        created_at: req.body?.createdAt || null,
      });

      await repos.events.record({
        delivery_id: deliveryId,
        source: 'usdt-pay',
        event_type: eventType,
        invoice_id: invoiceId,
        summary: `${eventType} (${d.network || '—'} ${d.expectedAmount || ''})`.trim(),
        payload_json: JSON.stringify({ id: deliveryId, event: eventType, invoiceId, status, network: d.network || null, expectedAmount: d.expectedAmount || null }),
      });

      const docNo = saved.receipt_number || saved.invoice_number;
      return res.json({
        ok: true,
        invoiceNumber: saved.invoice_number,
        receiptNumber: saved.receipt_number || null,
        receiptUrl: receiptUrlFor(req, docNo),
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/events', async (req, res, next) => {
    try {
      if (!config.eventsWebhookSecret) {
        return res.status(503).json({ error: 'WEBHOOK_NOT_CONFIGURED', message: 'EVENTS_WEBHOOK_SECRET missing.' });
      }
      const ts = req.get('x-webhook-timestamp') || '';
      const sig = req.get('x-webhook-signature') || '';
      if (!verifyWebhookSignature(config.eventsWebhookSecret, ts, req.rawBody || '', sig)) {
        return res.status(401).json({ error: 'INVALID_SIGNATURE', message: 'Event signature check failed.' });
      }
      const deliveryId = req.get('x-webhook-id') || req.body?.id || null;
      if (deliveryId && (await repos.events.hasDelivery(deliveryId))) {
        return res.json({ ok: true, duplicate: true });
      }
      const eventType = String(req.body?.event || 'custom.event').slice(0, 80);
      await repos.events.record({
        delivery_id: deliveryId,
        source: String(req.body?.source || 'external').slice(0, 40),
        event_type: eventType,
        invoice_id: req.body?.invoiceId || null,
        summary: String(req.body?.summary || eventType).slice(0, 200),
        payload_json: JSON.stringify(req.body || {}).slice(0, 10_000),
      });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
