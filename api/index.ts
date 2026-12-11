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
  assertJwtConfig();
  getSupabaseAdminClient();
  // Fail-fast : ne jamais traiter de requête serverless avec une base non initialisée
  // Les migrations de production sont exécutées explicitement via GitHub Actions.
  // Ne jamais lancer de migrations ni de données de démonstration au démarrage serverless.
  await initDatabase({ skipMigrations: true, seed: false });
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
