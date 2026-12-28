import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();

function parsePositiveInt(raw, fallback, name) {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid positive integer for ${name}: "${raw}"`);
  }
  return n;
}

export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  return {
    port: parsePositiveInt(env.PORT, 5000, 'PORT'),
    host: (env.HOST || '127.0.0.1').trim(),
    publicBaseUrl: (env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '') || null,
    nodeEnv: (env.NODE_ENV || 'development').trim(),
    adminApiKey: (env.DATA_ADMIN_API_KEY || '').trim(),
    receiptLinkSecret: (env.RECEIPT_LINK_SECRET || '').trim(),
    paymentWebhookSecret: (env.PAYMENT_WEBHOOK_SECRET || '').trim(),
    eventsWebhookSecret: (env.EVENTS_WEBHOOK_SECRET || '').trim(),
    databaseUrl: (env.DATABASE_URL || '').trim(),
    databaseSchema: (env.DATABASE_SCHEMA || 'receipts').trim(),
    databasePath: path.resolve(env.DATABASE_PATH || './data/records.db'),
    rateLimitWindowMs: parsePositiveInt(env.RATE_LIMIT_WINDOW_MS, 60_000, 'RATE_LIMIT_WINDOW_MS'),
    rateLimitMaxRequests: parsePositiveInt(env.RATE_LIMIT_MAX_REQUESTS, 120, 'RATE_LIMIT_MAX_REQUESTS'),
  };
}
