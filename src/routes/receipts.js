import { Router } from 'express';
import { hasValidSessionCookie, isLoopbackRequest } from '../middleware/auth.js';
import { generateReceiptPdfBuffer } from '../services/pdfService.js';
import { renderReceiptHtml } from '../services/receiptHtml.js';
import { verifyReceiptToken } from '../utils/crypto.js';

export function createReceiptsRouter({ repos, config }) {
  const router = Router();

  function authorizeReceipt(req, docNo) {
    if (isLoopbackRequest(req) || hasValidSessionCookie(req, config.adminApiKey)) {
      return true;
    }
    const token = String(req.query.token || '');
    return verifyReceiptToken(config.receiptLinkSecret, docNo, token);
  }

  router.get('/:docNo', async (req, res, next) => {
    try {
      const docNo = String(req.params.docNo || '').trim().toUpperCase();
      const record = await repos.invoices.getByDocNumber(docNo);
      if (!record) {
        return res.status(404).send('Receipt or invoice not found.');
      }
      const canonicalNo = record.receipt_number || record.invoice_number;
      if (!authorizeReceipt(req, canonicalNo) && !authorizeReceipt(req, record.invoice_number)) {
        return res.status(403).send('Invalid or missing receipt access token.');
      }
      const profile = await repos.profile.get();
      const token = String(req.query.token || '');
      const pdfUrl = token
        ? `/receipts/${encodeURIComponent(canonicalNo)}/pdf?token=${encodeURIComponent(token)}`
        : `/receipts/${encodeURIComponent(canonicalNo)}/pdf`;
      res.set('Cache-Control', 'no-store');
      res.type('html').send(renderReceiptHtml(record, profile, pdfUrl));
    } catch (err) {
      next(err);
    }
  });

  router.get('/:docNo/pdf', async (req, res, next) => {
    try {
      const docNo = String(req.params.docNo || '').trim().toUpperCase();
      const record = await repos.invoices.getByDocNumber(docNo);
      if (!record) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Receipt or invoice not found.' });
      }
      const canonicalNo = record.receipt_number || record.invoice_number;
      if (!authorizeReceipt(req, canonicalNo) && !authorizeReceipt(req, record.invoice_number)) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Invalid or missing receipt access token.' });
      }
      const profile = await repos.profile.get();
      const buf = await generateReceiptPdfBuffer(record, profile);
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `attachment; filename="${canonicalNo}.pdf"`);
      res.set('Cache-Control', 'no-store');
      return res.send(buf);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
