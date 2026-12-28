import crypto from 'node:crypto';
import { safeEqual } from '../utils/crypto.js';

export const DATA_COOKIE_NAME = 'receipts_admin_session';
const SESSION_TTL_SECONDS = 12 * 3600;

function signSession(apiKey, exp) {
  return crypto
    .createHmac('sha256', apiKey)
    .update(`receipts-admin-session:v1:${exp}`, 'utf8')
    .digest('hex');
}

export function buildSessionCookie(apiKey, { secure = false } = {}) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const sig = signSession(apiKey, exp);
  const parts = [
    `${DATA_COOKIE_NAME}=${exp}.${sig}`,
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookie({ secure = false } = {}) {
  const parts = [`${DATA_COOKIE_NAME}=`, 'Path=/', 'Max-Age=0', 'HttpOnly', 'SameSite=Strict'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function readCookie(cookieHeader, name) {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return '';
}

export function hasValidSessionCookie(req, apiKey) {
  if (!apiKey) return false;
  const raw = readCookie(req.get('cookie'), DATA_COOKIE_NAME);
  const dot = raw.indexOf('.');
  if (dot <= 0) return false;
  const exp = Number(raw.slice(0, dot));
  const sig = raw.slice(dot + 1);
  if (!Number.isInteger(exp) || Math.floor(Date.now() / 1000) > exp) return false;
  return safeEqual(sig, signSession(apiKey, exp));
}

export function createApiKeyAuth(apiKey) {
  return function requireApiKey(req, res, next) {
    if (!apiKey) {
      return res.status(503).json({
        error: 'SERVER_MISCONFIGURED',
        message: 'DATA_ADMIN_API_KEY is not configured on the server.',
      });
    }
    const authHeader = req.get('authorization') || '';
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : (req.get('x-api-key') || '').trim();
    if (!token || !safeEqual(token, apiKey)) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing or invalid API key.' });
    }
    return next();
  };
}

export function isLoopbackRequest(req) {
  const hasProxy = Boolean(req.get('x-forwarded-for') || req.get('x-real-ip'));
  const remote = req.socket?.remoteAddress || '';
  return !hasProxy && (remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1');
}

export function createLocalOrApiKeyAuth(apiKey) {
  const requireKey = createApiKeyAuth(apiKey);
  return function requireLocalOrApiKey(req, res, next) {
    if (isLoopbackRequest(req)) return next();
    if (hasValidSessionCookie(req, apiKey)) return next();
    return requireKey(req, res, next);
  };
}
