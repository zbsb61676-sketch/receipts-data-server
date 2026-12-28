import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { maskLicenseKey, signReceiptToken } from '../utils/crypto.js';
import { rowsToCsv } from '../utils/csv.js';

const profileSchema = z.object({
  businessName: z.string().trim().min(1).max(120),
  ownerName: z.string().trim().max(120).optional().default(''),
  supportEmail: z.string().trim().email().max(160).optional().or(z.literal('')).nullable(),
  address: z.string().trim().max(260).optional().nullable(),
  taxId: z.string().trim().max(80).optional().nullable(),
  taxRatePercent: z.coerce.number().min(0).max(50).optional().default(0),
  invoicePrefix: z.string().trim().regex(/^[A-Za-z0-9]{2,8}$/).optional().default('INV'),
  receiptPrefix: z.string().trim().regex(/^[A-Za-z0-9]{2,8}$/).optional().default('RCP'),
  footerNote: z.string().trim().max(300).optional().default('Thank you for your purchase.'),
});

const createManualSchema = z.object({
  productTitle: z.string().trim().min(1).max(140),
  productSlug: z.string().trim().max(64).optional().nullable(),
  buyerEmail: z.string().trim().email().max(160).optional().or(z.literal('')).nullable(),
  source: z.enum(['zapupi', 'manual', 'cash', 'usdt-pay']).default('zapupi'),
  network: z.string().trim().max(24).optional().nullable(),
  fiatCurrency: z.string().trim().min(3).max(5).optional().nullable(),
  fiatAmount: z.union([z.string(), z.number()]).optional().nullable(),
  expectedAmount: z.union([z.string(), z.number()]).optional().nullable(),
  exchangeRate: z.union([z.string(), z.number()]).optional().nullable(),
  status: z.enum(['pending', 'paid', 'paid_late']).default('paid'),
  txHash: z.string().trim().max(128).optional().nullable(),
  externalOrderId: z.string().trim().max(128).optional().nullable(),
  licenseKey: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(400).optional().nullable(),
});

export function createAdminRouter({ repos, config }) {
  const router = Router();

  function serializeRecord(req, r) {
    const base = config.publicBaseUrl || `${req.protocol}://${req.get('host')}`;
    const docNo = r.receipt_number || r.invoice_number;
    const token = signReceiptToken(config.receiptLinkSecret, docNo);
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    return {
      invoiceId: r.invoice_id,
      invoiceNumber: r.invoice_number,
      receiptNumber: r.receipt_number,
      externalOrderId: r.external_order_id,
      source: r.source,
      productSlug: r.product_slug,
      productTitle: r.product_title,
      buyerEmail: r.buyer_email,
      network: r.network,
      expectedAmount: r.expected_amount,
      fiatCurrency: r.fiat_currency,
      fiatAmount: r.fiat_amount,
      exchangeRate: r.exchange_rate,
      taxRatePercent: r.tax_rate_percent,
      status: r.status,
      txHash: r.tx_hash,
      licenseKeyMasked: r.license_key_masked,
      notes: r.notes,
      paidAt: r.paid_at,
      createdAt: r.created_at,
      htmlUrl: `/receipts/${encodeURIComponent(docNo)}${qs}`,
      pdfUrl: `/receipts/${encodeURIComponent(docNo)}/pdf${qs}`,
      shareUrl: `${base}/receipts/${encodeURIComponent(docNo)}${qs}`,
    };
  }

  router.get('/overview', async (_req, res, next) => {
    try {
      const [stats, profile, recentEvents] = await Promise.all([
        repos.stats(),
        repos.profile.get(),
        repos.events.list(25),
      ]);
      res.json({
        stats,
        webhookConfigured: Boolean(config.paymentWebhookSecret),
        profile: {
          businessName: profile.business_name,
          ownerName: profile.owner_name,
          supportEmail: profile.support_email || '',
          address: profile.address || '',
          taxId: profile.tax_id || '',
          taxRatePercent: profile.tax_rate_percent,
          invoicePrefix: profile.invoice_prefix,
          receiptPrefix: profile.receipt_prefix,
          footerNote: profile.footer_note,
        },
        recentEvents: recentEvents.map((ev) => ({
          id: ev.id,
          source: ev.source,
          eventType: ev.event_type,
          invoiceId: ev.invoice_id,
          summary: ev.summary,
          receivedAt: ev.received_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/profile', async (req, res, next) => {
    try {
      const p = profileSchema.parse(req.body);
      const updated = await repos.profile.update({
        business_name: p.businessName,
        owner_name: p.ownerName || '',
        support_email: p.supportEmail || null,
        address: p.address || null,
        tax_id: p.taxId || null,
        tax_rate_percent: p.taxRatePercent ?? 0,
        invoice_prefix: p.invoicePrefix.toUpperCase(),
        receipt_prefix: p.receiptPrefix.toUpperCase(),
        footer_note: p.footerNote,
        updated_at: new Date().toISOString(),
      });
      res.json({
        profile: {
          businessName: updated.business_name,
          ownerName: updated.owner_name,
          supportEmail: updated.support_email || '',
          address: updated.address || '',
          taxId: updated.tax_id || '',
          taxRatePercent: updated.tax_rate_percent,
          invoicePrefix: updated.invoice_prefix,
          receiptPrefix: updated.receipt_prefix,
          footerNote: updated.footer_note,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/invoices', async (req, res, next) => {
    try {
      const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
      const search = typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined;
      const rows = await repos.invoices.list({ status, search, limit: req.query.limit });
      res.json({ invoices: rows.map((r) => serializeRecord(req, r)) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/invoices', async (req, res, next) => {
    try {
      const p = createManualSchema.parse(req.body);
      const invoiceId = `man_${crypto.randomUUID()}`;
      const saved = await repos.invoices.upsertFromOrder({
        invoice_id: invoiceId,
        external_order_id: p.externalOrderId || null,
        source: p.source,
        product_slug: p.productSlug || null,
        product_title: p.productTitle,
        buyer_email: p.buyerEmail || null,
        network: p.network || (p.source === 'zapupi' ? 'UPI' : 'MANUAL'),
        expected_amount:
          p.expectedAmount != null && String(p.expectedAmount).trim() !== ''
            ? String(p.expectedAmount).trim()
            : null,
        fiat_currency: p.fiatCurrency ? p.fiatCurrency.toUpperCase() : null,
        fiat_amount:
          p.fiatAmount != null && String(p.fiatAmount).trim() !== '' ? String(p.fiatAmount).trim() : null,
        exchange_rate:
          p.exchangeRate != null && String(p.exchangeRate).trim() !== '' ? String(p.exchangeRate).trim() : null,
        status: p.status,
        tx_hash: p.txHash || null,
        license_key_masked: p.licenseKey ? maskLicenseKey(p.licenseKey) : null,
        notes: p.notes || null,
      });
      await repos.events.record({
        delivery_id: `manual_${invoiceId}`,
        source: p.source,
        event_type: p.status === 'paid' ? 'receipt.created' : 'invoice.created',
        invoice_id: invoiceId,
        summary: `Manual ${saved.receipt_number || saved.invoice_number}: ${p.productTitle}`,
        payload_json: JSON.stringify({ invoiceId, source: p.source, status: p.status }),
      });
      res.status(201).json({ invoice: serializeRecord(req, saved) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/invoices/:invoiceId', async (req, res, next) => {
    try {
      const deleted = await repos.invoices.delete(req.params.invoiceId);
      if (!deleted) return res.status(404).json({ error: 'NOT_FOUND', message: 'Record not found.' });
      return res.json({ deleted: true });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/export/invoices.csv', async (_req, res, next) => {
    try {
      const rows = await repos.invoices.listAll();
      const headers = [
        'Invoice Number', 'Receipt Number', 'Invoice ID', 'Status', 'Source', 'Product',
        'Buyer Email', 'Network', 'USDT Amount', 'Fiat Amount', 'Fiat Currency',
        'Tax %', 'TxHash', 'Masked Key', 'Paid At', 'Created At',
      ];
      const csv = rowsToCsv(
        headers,
        rows.map((r) => [
          r.invoice_number, r.receipt_number || '', r.invoice_id, r.status, r.source, r.product_title,
          r.buyer_email || '', r.network || '', r.expected_amount || '', r.fiat_amount || '',
          r.fiat_currency || '', r.tax_rate_percent || 0, r.tx_hash || '', r.license_key_masked || '',
          r.paid_at || '', r.created_at,
        ])
      );
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="invoices-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(csv);
    } catch (err) {
      next(err);
    }
  });

  router.get('/export/backup.json', async (_req, res, next) => {
    try {
      const [profile, invoices, events] = await Promise.all([
        repos.profile.get(),
        repos.invoices.listAll(),
        repos.events.listAll(),
      ]);
      const backup = {
        exportedAt: new Date().toISOString(),
        service: 'receipts-data-server',
        profile,
        invoices,
        events,
      };
      res.set('Content-Type', 'application/json; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="records-backup-${new Date().toISOString().slice(0, 10)}.json"`);
      res.send(JSON.stringify(backup, null, 2));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
