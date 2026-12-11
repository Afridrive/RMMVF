import type { IncomingMessage, ServerResponse } from 'node:http';
import { createExpressApp } from '../src/server/app.ts';
import { assertJwtConfig } from '../src/server/auth.ts';
import { initDatabase } from '../src/server/db.ts';
import { getSupabaseAdminClient } from '../src/server/lib/supabase.ts';

const app = createExpressApp();

export default async function serverlessHandler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  assertJwtConfig();
  getSupabaseAdminClient();

  // Les migrations de production sont exécutées exclusivement par GitHub Actions.
  // Aucun seed ni aucune migration au démarrage des fonctions serverless.
  await initDatabase({ skipMigrations: true, seed: false });

  return app(
    req as Parameters<typeof app>[0],
    res as Parameters<typeof app>[1],
  );
}
