import crypto from 'node:crypto';

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signWebhookPayload(secret, timestamp, rawBody) {
  const hmac = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `sha256=${hmac}`;
}

export function verifyWebhookSignature(secret, timestamp, rawBody, signatureHeader, maxAgeSeconds = 300) {
  if (!secret || !timestamp || !signatureHeader) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > maxAgeSeconds) return false;
  const expected = signWebhookPayload(secret, String(timestamp), rawBody);
  return safeEqual(expected, signatureHeader);
}

export function signReceiptToken(secret, receiptNo) {
  if (!secret || !receiptNo) return '';
  return crypto
    .createHmac('sha256', secret)
    .update(`receipt-access:v1:${String(receiptNo).toUpperCase()}`, 'utf8')
    .digest('base64url')
    .slice(0, 32);
}

export function verifyReceiptToken(secret, receiptNo, token) {
  if (!secret || !receiptNo || !token) return false;
  return safeEqual(signReceiptToken(secret, receiptNo), String(token));
}

export function maskLicenseKey(key) {
  const s = String(key || '').trim();
  if (!s) return null;
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}-****-****-${s.slice(-4)}`;
}

export function escapeHtml(val) {
  return String(val ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}
