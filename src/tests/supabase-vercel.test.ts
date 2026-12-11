import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import knex from 'knex';
import request from 'supertest';
import { createExpressApp } from '../server/app.ts';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import {
  buildPostgresKnexConfig,
  resolvePostgresSslConfig,
} from '../server/db/knexfile.ts';
import {
  getSupabaseAdminClient,
  getSupabaseConfig,
  isSupabaseDbUrl,
  resetSupabaseSingletonsForTest,
} from '../server/lib/supabase.ts';

test('1. Supabase DB URL detection & automatic strict SSL config in Knex', () => {
  const supabaseUrl =
    'postgresql://postgres.abcdef:secret@aws-0-eu-west-1.pooler.supabase.com:6543/postgres';
  assert.equal(isSupabaseDbUrl(supabaseUrl), true);
  assert.equal(isSupabaseDbUrl('postgres://localhost:5432/restomax'), false);

  const prevReject = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED;
  const prevCa = process.env.PG_SSL_CA;
  const prevDbCa = process.env.DATABASE_SSL_CA;
  delete process.env.DATABASE_SSL_REJECT_UNAUTHORIZED;
  delete process.env.PG_SSL_CA;
  delete process.env.DATABASE_SSL_CA;

  try {
    const cfg = buildPostgresKnexConfig(supabaseUrl);
    assert.equal(cfg.client, 'pg');
    assert.equal((cfg.pool as { propagateCreateError?: boolean }).propagateCreateError, true);
    assert.equal((cfg.pool as { acquireTimeoutMillis?: number }).acquireTimeoutMillis, 10_000);
    assert.equal((cfg.connection as { connectionTimeoutMillis?: number }).connectionTimeoutMillis, 8_000);
    assert.deepEqual(
      (cfg.connection as { ssl: unknown }).ssl,
      { rejectUnauthorized: true },
    );

    assert.equal(resolvePostgresSslConfig(false), false);

    process.env.PG_SSL_CA = '-----BEGIN CERTIFICATE-----\\nABC\\n-----END CERTIFICATE-----';
    assert.deepEqual(resolvePostgresSslConfig(true), {
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----',
    });

    delete process.env.PG_SSL_CA;
    process.env.DATABASE_SSL_REJECT_UNAUTHORIZED = 'false';
    assert.deepEqual(resolvePostgresSslConfig(true), {
      rejectUnauthorized: false,
    });
  } finally {
    if (prevReject === undefined) delete process.env.DATABASE_SSL_REJECT_UNAUTHORIZED;
    else process.env.DATABASE_SSL_REJECT_UNAUTHORIZED = prevReject;
    if (prevCa === undefined) delete process.env.PG_SSL_CA;
    else process.env.PG_SSL_CA = prevCa;
    if (prevDbCa === undefined) delete process.env.DATABASE_SSL_CA;
    else process.env.DATABASE_SSL_CA = prevDbCa;
  }
});

test('2. Supabase runtime config & Admin client initialization', () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    delete process.env.SUPABASE_URL;
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.VITE_SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetSupabaseSingletonsForTest();

    const emptyCfg = getSupabaseConfig();
    assert.equal(emptyCfg.configured, false);
    assert.equal(getSupabaseAdminClient(), null);

    process.env.SUPABASE_URL = 'https://demo-project.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-placeholder';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-placeholder';
    resetSupabaseSingletonsForTest();

    const activeCfg = getSupabaseConfig();
    assert.equal(activeCfg.configured, true);
    assert.equal(activeCfg.realtimeReady, true);
    assert.ok(getSupabaseAdminClient() !== null);
  } finally {
    process.env.SUPABASE_URL = prevUrl;
    process.env.SUPABASE_ANON_KEY = prevAnon;
    process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    resetSupabaseSingletonsForTest();
  }
});

test('3. Supabase schema.sql & seed.sql contain all multi-tenant tables, RLS, and Realtime', () => {
  const schemaPath = path.resolve(process.cwd(), 'supabase/schema.sql');
  const seedPath = path.resolve(process.cwd(), 'supabase/seed.sql');
  assert.equal(fs.existsSync(schemaPath), true);
  assert.equal(fs.existsSync(seedPath), true);

  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  const requiredTables = [
    'platform_settings',
    'plans',
    'tenants',
    'restaurants',
    'roles',
    'users',
    'restaurant_members',
    'sessions',
    'subscriptions',
    'platform_invoices',
    'menu_categories',
    'menu_items',
    'dining_tables',
    'qr_codes',
    'qr_table_sessions',
    'orders',
    'order_items',
    'payments',
    'stocks',
    'stock_movements',
    'menu_item_recipes',
    'stock_alert_settings',
    'notifications',
    'customers',
    'reservations',
    'expenses',
    'support_tickets',
    'ticket_messages',
    'audit_logs',
    'contact_leads',
  ];

  for (const tbl of requiredTables) {
    assert.equal(
      schemaSql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`),
      true,
      `Missing table ${tbl} in supabase/schema.sql`,
    );
  }

  assert.equal(schemaSql.includes('ENABLE ROW LEVEL SECURITY'), true);
  assert.equal(schemaSql.includes('public.current_tenant_id()'), true);
  assert.equal(schemaSql.includes('supabase_realtime'), true);
  assert.equal(schemaSql.includes('trg_restaurants_sync_tenant'), true);

  const coreMigrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/202611200001_core_schema.sql',
  );
  assert.equal(fs.existsSync(coreMigrationPath), true);
  const coreMigrationSql = fs.readFileSync(coreMigrationPath, 'utf8');
  for (const tbl of [
    'tenants',
    'restaurants',
    'roles',
    'users',
    'restaurant_members',
    'menu_categories',
    'menu_items',
    'dining_tables',
    'orders',
    'order_items',
  ]) {
    assert.equal(
      coreMigrationSql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`),
      true,
      `Missing core table ${tbl} in core migration SQL`,
    );
  }
  assert.equal(coreMigrationSql.includes("'role_owner'"), true);
  assert.equal(coreMigrationSql.includes("'OWNER'"), true);
  assert.equal(coreMigrationSql.includes('tenant_isolation_order_items'), true);

  const seedSql = fs.readFileSync(seedPath, 'utf8');
  assert.equal(seedSql.includes('rest_sillage_01'), true);
  assert.equal(seedSql.includes('proprietaire@lesillage.ci'), true);
  assert.equal(seedSql.includes('menu_item_recipes'), true);
});

test('4. Full Knex migration 0004 runs cleanly and Vercel config + api/index.ts are valid', async () => {
  const k = knex({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
    migrations: {
      directory: path.resolve(process.cwd(), 'src/server/migrations'),
      extension: 'ts',
    },
  });

  try {
    await k.migrate.latest();
    assert.equal(await k.schema.hasTable('orders'), true);
    assert.equal(await k.schema.hasTable('menu_item_recipes'), true);
    assert.equal(await k.schema.hasTable('stock_alert_settings'), true);
    assert.equal(await k.schema.hasTable('audit_logs'), true);
    assert.equal(await k.schema.hasColumn('b2b_invoices', 'converted_invoice_id'), true);
    assert.equal(await k.schema.hasColumn('b2b_invoices', 'source_proforma_id'), true);
  } finally {
    await k.destroy();
  }

  const vercelJsonPath = path.resolve(process.cwd(), 'vercel.json');
  const apiEntryPath = path.resolve(process.cwd(), 'api/index.ts');
  const apiHandlerPath = path.resolve(process.cwd(), 'api/handler.ts');
  const apiBuildScriptPath = path.resolve(process.cwd(), 'scripts/build-vercel-api.mjs');
  assert.equal(fs.existsSync(vercelJsonPath), true);
  assert.equal(fs.existsSync(apiEntryPath), true);
  assert.equal(fs.existsSync(apiHandlerPath), true);
  assert.equal(fs.existsSync(apiBuildScriptPath), true);

  const vercelConfig = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf8')) as {
    framework: string;
    outputDirectory: string;
    env: Record<string, string>;
    installCommand: string;
    buildCommand: string;
    functions: Record<
      string,
      { memory?: number; maxDuration?: number; includeFiles?: string }
    >;
    headers: Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>;
    rewrites: Array<{ source: string; destination: string }>;
  };
  assert.equal(vercelConfig.framework, 'vite');
  assert.equal(vercelConfig.outputDirectory, 'dist');
  assert.equal(vercelConfig.env.NODE_ENV, 'production');
  assert.equal(vercelConfig.env.DATABASE_CLIENT, 'pg');
  assert.equal(vercelConfig.env.DATABASE_SSL, 'true');
  assert.equal(vercelConfig.env.DB_POOL_MIN, '0');
  assert.equal(vercelConfig.env.DB_POOL_MAX, '1');
  assert.equal(vercelConfig.installCommand, 'bun install --frozen-lockfile');
  assert.equal(vercelConfig.buildCommand, 'bun run build');
  assert.equal(vercelConfig.env.PAYMENT_MODE, 'TEST');
  assert.equal(vercelConfig.env.PAYMENT_GATEWAY_PROVIDER, 'UNIVERSAL_API');
  assert.equal(
    vercelConfig.functions['api/index.ts']?.includeFiles,
    'dist-server/**/*.js',
    'Serverless runtime must include the transpiled JavaScript bundle, not raw TypeScript migrations',
  );
  const apiSource = fs.readFileSync(apiEntryPath, 'utf8');
  const apiHandlerSource = fs.readFileSync(apiHandlerPath, 'utf8');
  const apiBuildScript = fs.readFileSync(apiBuildScriptPath, 'utf8');
  assert.equal(apiSource.includes('bundledHandlerPath'), true);
  assert.equal(apiHandlerSource.includes('skipMigrations: true'), true);
  assert.equal(apiHandlerSource.includes('seed: false'), true);
  assert.equal(apiBuildScript.includes("target: 'node24'"), true);
  assert.equal(apiBuildScript.includes("bundle: true"), true);
  assert.equal(
    vercelConfig.headers.some((h) => h.source === '/assets/(.*)'),
    true,
  );
  assert.equal(
    vercelConfig.headers.some((h) => h.source === '/api/(.*)'),
    true,
  );
  assert.equal(
    vercelConfig.rewrites.some(
      (r) => r.source === '/api/(.*)' && r.destination === '/api/index.ts',
    ),
    true,
  );
  const rootCsp = vercelConfig.headers
    .find((h) => h.source === '/(.*)')
    ?.headers.find((hdr) => hdr.key === 'Content-Security-Policy')?.value;
  assert.ok(rootCsp?.includes("style-src 'self' https://fonts.googleapis.com"));
  assert.ok(rootCsp?.includes("style-src-elem 'self' https://fonts.googleapis.com"));
  assert.ok(rootCsp?.includes("style-src-attr 'unsafe-inline'"));

  // Public /api/health exposes liveness only, not database or instance metadata.
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok', service: 'restomax' });
    assert.equal('supabaseConfigured' in res.body, false);
    assert.equal('supabaseRealtimeReady' in res.body, false);
    assert.equal('postgresConnected' in res.body, false);
  } finally {
    await closeDatabase();
  }
});
