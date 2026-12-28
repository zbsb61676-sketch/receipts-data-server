import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import {
  buildSessionCookie,
  clearSessionCookie,
  createApiKeyAuth,
  createLocalOrApiKeyAuth,
} from './middleware/auth.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { createAdminRouter } from './routes/admin.js';
import { createReceiptsRouter } from './routes/receipts.js';
import { createWebhooksRouter } from './routes/webhooks.js';
import { safeEqual } from './utils/crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '..', 'public');

export function createApp({ config, repos }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
        },
      },
    })
  );

  app.use(
    express.json({
      limit: '150kb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  app.use('/static', express.static(publicDir));

  app.get('/', (req, res) => {
    if ((req.get('accept') || '').includes('text/html')) {
      return res.redirect('/admin');
    }
    return res.json({ service: 'receipts-data-server', status: 'running', health: '/health', admin: '/admin' });
  });

  app.get('/admin', (_req, res) => res.sendFile(path.join(publicDir, 'admin.html')));

  app.get('/health', (_req, res) => {
    res.json({
      service: 'receipts-data-server',
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      webhookConfigured: Boolean(config.paymentWebhookSecret),
    });
  });

  // Public receipt HTML + PDF viewer (capability token or admin session required)
  app.use('/receipts', createReceiptsRouter({ repos, config }));

  // Signed webhook receivers
  app.use('/webhooks', createWebhooksRouter({ repos, config }));

  // Admin auth cookies (remote HTTPS access)
  const authLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 15 });
  app.post('/admin/auth', authLimiter, (req, res) => {
    if (!config.adminApiKey) {
      return res.status(503).json({ error: 'SERVER_MISCONFIGURED', message: 'DATA_ADMIN_API_KEY is not configured.' });
    }
    const supplied = String(req.body?.apiKey || '').trim();
    if (!supplied || !safeEqual(supplied, config.adminApiKey)) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid admin API key.' });
    }
    res.set('Set-Cookie', buildSessionCookie(config.adminApiKey, { secure: config.nodeEnv === 'production' }));
    return res.json({ ok: true });
  });
  app.post('/admin/logout', (_req, res) => {
    res.set('Set-Cookie', clearSessionCookie({ secure: config.nodeEnv === 'production' }));
    return res.json({ ok: true });
  });

  const limiter = createRateLimiter({
    windowMs: config.rateLimitWindowMs,
    maxRequests: config.rateLimitMaxRequests,
  });
  const adminRouter = createAdminRouter({ repos, config });
  app.use('/admin/api', limiter, createLocalOrApiKeyAuth(config.adminApiKey), adminRouter);
  app.use('/api/v1', limiter, createApiKeyAuth(config.adminApiKey), adminRouter);

  app.use((req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` });
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof ZodError) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    console.error('[receipts-data-server] error:', err);
    return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' });
  });

  return app;
}
