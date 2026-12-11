import type { IncomingMessage, ServerResponse } from 'node:http';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  try {
    // Charge les modules serveur à l'intérieur du try/catch : une erreur
    // d'import (module natif, configuration ou dépendance) ne doit pas faire
    // échouer le chargement de la fonction Vercel avant notre diagnostic.
    const [
      { createExpressApp },
      { assertJwtConfig },
      { initDatabase },
      { getSupabaseAdminClient },
    ] = await Promise.all([
      import('../src/server/app.ts'),
      import('../src/server/auth.ts'),
      import('../src/server/db.ts'),
      import('../src/server/lib/supabase.ts'),
    ]);

    assertJwtConfig();
    getSupabaseAdminClient();

    // Les migrations de production sont exécutées exclusivement par GitHub Actions.
    // Aucun seed ni aucune migration au démarrage des fonctions serverless.
    await initDatabase({ skipMigrations: true, seed: false });

    const app = createExpressApp();
    return app(
      req as Parameters<typeof app>[0],
      res as Parameters<typeof app>[1],
    );
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    const code =
      typeof (err as { code?: unknown })?.code === 'string'
        ? (err as { code: string }).code
        : undefined;
    const safeMessage = error.message
      .replace(/(postgres(?:ql)?:)[^@\\s]+@/gi, '$1[REDACTED]@')
      .replace(/((?:password|pwd)=)[^&\\s]+/gi, '$1[REDACTED]');
    console.error('[api] Startup initialization failed', {
      name: error.name,
      code,
      message: safeMessage,
      stack: error.stack?.split('\\n').slice(0, 5).join('\\n'),
    });
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Service temporairement indisponible.' }));
    }
  }
}
