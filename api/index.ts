import type { IncomingMessage, ServerResponse } from 'node:http';
import { createExpressApp } from '../src/server/app.ts';
import { assertJwtConfig } from '../src/server/auth.ts';
import { initDatabase } from '../src/server/db.ts';
import { getSupabaseAdminClient } from '../src/server/lib/supabase.ts';

const app = createExpressApp();

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  try {
    assertJwtConfig();
    getSupabaseAdminClient();
    // Fail-fast : ne jamais traiter de requête serverless avec une base non initialisée.
    // Les migrations de production sont exécutées explicitement via GitHub Actions.
    // Ne jamais lancer de migrations ni de données de démonstration au démarrage serverless.
    await initDatabase({ skipMigrations: true, seed: false });
    return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    const code =
      typeof (err as { code?: unknown })?.code === 'string'
        ? (err as { code: string }).code
        : undefined;
    const safeMessage = error.message
      .replace(/(postgres(?:ql)?:\\/\\/)[^@\\s]+@/gi, '$1[REDACTED]@')
      .replace(/((?:password|pwd)=)[^&\\s]+/gi, '$1[REDACTED]');
    console.error('[api] Startup initialization failed', {
      name: error.name,
      code,
      message: safeMessage,
    });
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Service temporairement indisponible.' }));
    }
  }
}
