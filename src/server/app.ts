import express from 'express';
import crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import { publicRouter } from './routes/public.ts';
import { authRouter } from './routes/auth.ts';
import { restaurantRouter } from './routes/restaurant.ts';
import { superAdminRouter } from './routes/superadmin.ts';
import { resolveSafeBaseUrl } from './controllers/authController.ts';
import { logStructured } from './logger.ts';
import { recordHttpMetric } from './services/observabilityService.ts';
import { runScheduledJobs, verifyCronAuthorization } from './services/cronService.ts';

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveSeoBaseUrl(req: express.Request): string {
  try {
    return resolveSafeBaseUrl(req);
  } catch {
    return 'https://restomax.ci';
  }
}

export function createExpressApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    const rawRequestId = req.get('x-request-id')?.trim() || '';
    const requestId = /^[a-zA-Z0-9._-]{1,64}$/.test(rawRequestId)
      ? rawRequestId
      : crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), usb=(), payment=()');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.path.startsWith('/api')) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      );
    }
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
    const startedAt = Date.now();
    const requestPath = (req.originalUrl || req.path).split('?')[0];
    res.on('finish', () => {
      if (!requestPath.startsWith('/api')) return;
      const durationMs = Date.now() - startedAt;
      recordHttpMetric({
        method: req.method,
        path: requestPath,
        statusCode: res.statusCode,
        durationMs,
      });
      if (res.statusCode >= 500) {
        logStructured('error', 'http.request_failed', {
          requestId,
          method: req.method,
          path: requestPath,
          statusCode: res.statusCode,
          durationMs,
        });
      } else if (durationMs >= 1000) {
        logStructured('warn', 'http.request_slow', {
          requestId,
          method: req.method,
          path: requestPath,
          statusCode: res.statusCode,
          durationMs,
        });
      } else {
        logStructured('info', 'http.request', {
          requestId,
          method: req.method,
          path: requestPath,
          statusCode: res.statusCode,
          durationMs,
        });
      }
    });
    next();
  });

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody =
          buf.toString('utf8');
      },
    }),
  );
  app.use(cookieParser());

  app.use((req, res, next) => {
    const mutating =
      req.method === 'POST' ||
      req.method === 'PUT' ||
      req.method === 'PATCH' ||
      req.method === 'DELETE';
    const hasCookieAuth = Boolean(req.cookies?.restomax_token);
    const hasBearer =
      typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ');
    if (mutating && hasCookieAuth && !hasBearer) {
      const origin = req.get('origin');
      const host = (req.get('x-forwarded-host') || req.get('host') || '')
        .split(',')[0]
        .trim();
      if (!origin || !host) {
        res.status(403).json({ error: 'Origine requise pour cette opération.' });
        return;
      }
      try {
        const originUrl = new URL(origin);
        if (originUrl.host !== host || (originUrl.protocol !== 'https:' && req.secure)) {
          res.status(403).json({ error: 'Origine de requête non autorisée.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Origine invalide.' });
        return;
      }
    }
    next();
  });

  // Public liveness endpoint: keep infrastructure topology and diagnostics private.
  app.get('/api/health', async (_req, res) => {
    const { verifyDatabaseReady } = await import('./knex.ts');
    try {
      const dbHealth = await verifyDatabaseReady();
      if (!dbHealth.connected) {
        res.status(503).json({ status: 'error', service: 'restomax' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ status: 'ok', service: 'restomax' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur base de données';
      console.error('[Healthcheck] Base de données indisponible:', message);
      res.status(503).json({ status: 'error', service: 'restomax' });
    }
  });

  const handleCronRun = async (req: express.Request, res: express.Response) => {
    const auth = verifyCronAuthorization(
      req.headers.authorization,
      req.get('x-cron-secret'),
    );
    if ('error' in auth) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const forceRetryDue = req.query.force === 'true' || req.body?.forceRetryDue === true;
      const result = await runScheduledJobs('HTTP', { forceRetryDue });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur exécution cron.';
      res.status(500).json({ error: message });
    }
  };
  app.get('/api/cron/run', handleCronRun);
  app.post('/api/cron/run', handleCronRun);

  // SEO endpoints: robots.txt & dynamic sitemap.xml
  app.get('/robots.txt', (req, res) => {
    const baseUrl = resolveSeoBaseUrl(req).replace(/[\r\n]/g, '');
    res.type('text/plain').send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /app',
        'Disallow: /superadmin',
        'Disallow: /api',
        `Sitemap: ${baseUrl}/sitemap.xml`,
      ].join('\n'),
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = escapeXmlText(resolveSeoBaseUrl(req));
    const urls = [
      '/',
      '/fonctionnalites',
      '/tarifs',
      '/demonstration',
      '/a-propos',
      '/contact',
      '/faq',
      '/mentions-legales',
      '/confidentialite',
      '/cgu',
      '/cgv',
      '/cookies',
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${baseUrl}${u}</loc>
    <changefreq>weekly</changefreq>
  </url>`,
  )
  .join('\n')}
</urlset>`;
    res.type('application/xml').send(xml);
  });

  app.use('/api/public', publicRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/restaurant', restaurantRouter);
  app.use('/api/superadmin', superAdminRouter);

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (res.headersSent) return;
      const statusCode =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      const message =
        statusCode < 500 && err instanceof Error
          ? err.message
          : 'Erreur interne du serveur.';
      if (statusCode >= 500) {
        logStructured('error', 'http.unhandled_exception', {
          method: req.method,
          path: req.path,
          statusCode,
          error: err,
        });
      }
      res.status(statusCode).json({ error: message });
    },
  );

  return app;
}
