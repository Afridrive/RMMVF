import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import { WebSocket } from 'ws';
import { closeDatabase, generateId, getKnex, initTestDatabase } from '../server/db.ts';
import { authorizeWebSocketOrigin, setupWebSocketServer } from '../server/ws.ts';
import { escapeCsvCell } from '../server/services/restaurant/shared.ts';
import { exportOrdersCsv } from '../server/services/restaurant/financeService.ts';
import { exportAccountingCsv } from '../server/services/restaurant/accountingService.ts';
import {
  certifyFneInvoice,
  pinnedHttpsPostJson,
  updateFneSettings,
} from '../server/services/restaurant/fneService.ts';
import { operationsService } from '../server/services/operationsService.ts';
import type { AuthContext } from '../server/auth.ts';

let server: http.Server;
let basePort: number;
let restaurantId: string;
let ownerAuth: AuthContext;
let prevEncKey: string | undefined;
let prevJwtSecret: string | undefined;

test.before(async () => {
  prevEncKey = process.env.APP_ENCRYPTION_KEY;
  prevJwtSecret = process.env.JWT_SECRET;
  process.env.APP_ENCRYPTION_KEY =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  process.env.JWT_SECRET =
    'audit-test-jwt-secret-key-with-at-least-32-characters-long';

  await initTestDatabase(':memory:');
  const knex = getKnex();
  const rest = await knex('restaurants').select('id', 'name', 'slug').first();
  assert.ok(rest, 'Seeded restaurant expected');
  restaurantId = String(rest.id);

  const ownerUser = await knex('users')
    .select('id', 'email', 'full_name')
    .where({ email: 'proprietaire@lesillage.ci' })
    .first();
  assert.ok(ownerUser, 'Seeded owner expected');

  ownerAuth = {
    sessionId: generateId('sess'),
    userId: String(ownerUser.id),
    email: String(ownerUser.email),
    emailAddress: String(ownerUser.email),
    username: null,
    fullName: String(ownerUser.full_name),
    role: 'OWNER',
    userStatus: 'ACTIVE',
    restaurantId,
    restaurantName: String(rest.name),
    restaurantSlug: String(rest.slug),
    restaurantStatus: 'ACTIVE',
    permissions: ['finance:read', 'finance:write', 'menu:write', 'reports:read'],
  };

  server = http.createServer((_req, res) => {
    res.writeHead(404).end();
  });
  setupWebSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  basePort = (server.address() as { port: number }).port;
});

test.after(async () => {
  await closeDatabase();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  if (prevEncKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
  else process.env.APP_ENCRYPTION_KEY = prevEncKey;
  if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = prevJwtSecret;
});

test('1. WebSocket Origin check rejects cross-origin upgrades and permits same-origin', async () => {
  assert.equal(
    authorizeWebSocketOrigin({
      headers: { host: 'app.restomax.ci', origin: 'https://evil.example' },
    }),
    false,
  );
  assert.equal(
    authorizeWebSocketOrigin({
      headers: { host: 'app.restomax.ci', origin: 'null' },
    }),
    false,
  );
  assert.equal(
    authorizeWebSocketOrigin({
      headers: {
        host: 'app.restomax.ci',
        'x-forwarded-proto': 'https',
        origin: 'http://app.restomax.ci',
      },
    }),
    false,
  );
  assert.equal(
    authorizeWebSocketOrigin({
      headers: {
        'x-forwarded-host': 'app.restomax.ci, proxy.internal',
        'x-forwarded-proto': 'https',
        origin: 'https://app.restomax.ci',
      },
    }),
    true,
  );

  // Real HTTP upgrade handshake rejection for forged browser Origin
  const rejectedStatus = await new Promise<number>((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${basePort}/ws?room=restaurant:${restaurantId}`,
      { headers: { Origin: 'https://evil-attacker.example' } },
    );
    ws.on('unexpected-response', (_req, res) => {
      resolve(res.statusCode || 0);
      ws.terminate();
    });
    ws.on('open', () => {
      ws.terminate();
      reject(new Error('Cross-origin WebSocket upgrade should not succeed'));
    });
    ws.on('error', () => {
      // unexpected-response fires before close/error when 403 is returned
    });
  });
  assert.equal(rejectedStatus, 403);
});

test('2. CSV exports neutralize formula payloads including leading whitespace and tabs', async () => {
  assert.equal(escapeCsvCell('=1+1'), '"\'=1+1"');
  assert.equal(escapeCsvCell('  =HYPERLINK("https://evil","x")'), '"\'  =HYPERLINK(""https://evil"",""x"")"');
  assert.equal(escapeCsvCell('\t+CMD()'), '"\'\t+CMD()"');
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), '"\'@SUM(A1:A2)"');
  assert.equal(escapeCsvCell('Client Normal'), '"Client Normal"');

  const knex = getKnex();
  const orderId = generateId('ord');
  const nowIso = new Date().toISOString();
  await knex('orders').insert({
    id: orderId,
    restaurant_id: restaurantId,
    order_number: 'ORD-CSV-1',
    order_type: 'QR_TABLE',
    customer_name: ' =HYPERLINK("https://attacker.example","Click")',
    customer_phone: '+2250700000000',
    status: 'PAID',
    subtotal_xof: 5000,
    tax_xof: 0,
    discount_xof: 0,
    delivery_fee_xof: 0,
    total_xof: 5000,
    paid_xof: 5000,
    created_at: nowIso,
    updated_at: nowIso,
  });

  const ordersCsv = await exportOrdersCsv(restaurantId);
  assert.match(ordersCsv, /"' =HYPERLINK/);
  assert.match(ordersCsv, /"'\+2250700000000"/);
  assert.doesNotMatch(ordersCsv, /," =HYPERLINK/);

  const accountingCsv = await exportAccountingCsv(restaurantId);
  assert.ok(accountingCsv.startsWith('\uFEFFJournal,Numero_Piece'));
});

test('3. Combos reject unsafe imageUrl schemes and allow safe URLs or data URIs', async () => {
  const knex = getKnex();
  const menuItem = await knex('menu_items')
    .select('id', 'name')
    .where('restaurant_id', restaurantId)
    .first();
  assert.ok(menuItem, 'Seeded menu item expected');

  const baseComboPayload = {
    name: 'Formule Audit Sécurité',
    priceXof: 7500,
    items: [{ label: String(menuItem.name), quantity: 1, menuItemId: String(menuItem.id) }],
  };

  await assert.rejects(
    operationsService.createCombo(ownerAuth, {
      ...baseComboPayload,
      imageUrl: 'javascript:alert(1)',
    }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 400,
  );

  await assert.rejects(
    operationsService.createCombo(ownerAuth, {
      ...baseComboPayload,
      imageUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+',
    }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 400,
  );

  const created = await operationsService.createCombo(ownerAuth, {
    ...baseComboPayload,
    imageUrl: 'https://cdn.example.com/combo.webp',
  });
  assert.equal(created?.imageUrl, 'https://cdn.example.com/combo.webp');

  await assert.rejects(
    operationsService.updateCombo(ownerAuth, String(created!.id), {
      imageUrl: 'vbscript:msgbox(1)',
    }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 400,
  );
});

test('4. FNE verification token derives from configured secret without hardcoded fallback literal', async () => {
  delete process.env.FNE_VERIFICATION_SALT;
  process.env.JWT_SECRET = 'secret-alpha-32-chars-minimum-entropy-ok';
  const inv1 = await certifyFneInvoice(ownerAuth, {
    clientName: 'Client Alpha',
    clientType: 'B2C',
    invoiceType: 'SALE',
    items: [{ description: 'Plat test 1', quantity: 1, unitPriceHtXof: 10000, taxRatePercent: 18 }],
  });

  process.env.JWT_SECRET = 'secret-beta-32-chars-minimum-entropy-ok!';
  const inv2 = await certifyFneInvoice(ownerAuth, {
    clientName: 'Client Beta',
    clientType: 'B2C',
    invoiceType: 'SALE',
    items: [{ description: 'Plat test 2', quantity: 1, unitPriceHtXof: 10000, taxRatePercent: 18 }],
  });

  assert.match(inv1.fneToken, /^DGI-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
  assert.match(inv2.fneToken, /^DGI-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
  assert.notEqual(inv1.fneToken, inv2.fneToken);
});

test('5. B2B proforma conversion locks prevent duplicate conversion and lock cancelled proformas', async () => {
  const proforma = await operationsService.createB2bInvoice(ownerAuth, {
    docType: 'PROFORMA',
    clientName: 'Groupe Lagune SA',
    clientCompany: 'Groupe Lagune',
    clientTaxId: 'CI2026999X',
    items: [{ description: 'Banquet direction', quantity: 2, unitPriceXof: 45000 }],
  });
  assert.ok(proforma);

  // Concurrent conversions -> exactly one succeeds and the second fails with 409
  const outcomes = await Promise.allSettled([
    operationsService.convertProformaToInvoice(ownerAuth, proforma.id),
    operationsService.convertProformaToInvoice(ownerAuth, proforma.id),
  ]);
  const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
  const rejected = outcomes.filter((o) => o.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(
    ((rejected[0] as PromiseRejectedResult).reason as { statusCode?: number })?.statusCode,
    409,
  );

  // Converted proforma cannot be edited, cancelled, or deleted
  await assert.rejects(
    operationsService.updateB2bInvoice(ownerAuth, proforma.id, { clientName: 'Modifié' }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.updateB2bInvoiceStatus(ownerAuth, proforma.id, 'CANCELLED'),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.deleteB2bInvoice(ownerAuth, proforma.id),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );

  // Cancelled proforma cannot be converted
  const cancelledProforma = await operationsService.createB2bInvoice(ownerAuth, {
    docType: 'PROFORMA',
    clientName: 'Client Annulé',
    status: 'DRAFT',
    items: [{ description: 'Cocktail', quantity: 1, unitPriceXof: 20000 }],
  });
  assert.ok(cancelledProforma);
  await operationsService.updateB2bInvoiceStatus(ownerAuth, cancelledProforma.id, 'CANCELLED');
  await assert.rejects(
    operationsService.convertProformaToInvoice(ownerAuth, cancelledProforma.id),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
});

test('6. FNE-certified B2B invoices become immutable and block concurrent duplicate FNE certification', async () => {
  const b2b = await operationsService.createB2bInvoice(ownerAuth, {
    docType: 'INVOICE',
    clientName: 'Ivoire Telecom',
    clientCompany: 'Ivoire Telecom SA',
    clientTaxId: '2409988A',
    status: 'SENT',
    items: [{ description: 'Déjeuner séminaire', quantity: 10, unitPriceXof: 12000 }],
  });
  assert.ok(b2b);

  // Concurrent FNE certification on the same B2B invoice -> only one succeeds
  const certResults = await Promise.allSettled([
    certifyFneInvoice(ownerAuth, {
      sourceType: 'B2B_INVOICE',
      sourceId: b2b.id,
      clientType: 'B2B',
    }),
    certifyFneInvoice(ownerAuth, {
      sourceType: 'B2B_INVOICE',
      sourceId: b2b.id,
      clientType: 'B2B',
    }),
  ]);
  const certOk = certResults.filter((r) => r.status === 'fulfilled');
  const certFail = certResults.filter((r) => r.status === 'rejected');
  assert.equal(certOk.length, 1);
  assert.equal(certFail.length, 1);
  assert.equal(
    ((certFail[0] as PromiseRejectedResult).reason as { statusCode?: number })?.statusCode,
    409,
  );

  // FNE-certified B2B invoice rejects content edits, downgrade to DRAFT/CANCELLED, and deletion
  await assert.rejects(
    operationsService.updateB2bInvoice(ownerAuth, b2b.id, { clientName: 'Fraude' }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.updateB2bInvoiceStatus(ownerAuth, b2b.id, 'CANCELLED'),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.updateB2bInvoiceStatus(ownerAuth, b2b.id, 'DRAFT'),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.deleteB2bInvoice(ownerAuth, b2b.id),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
});

test('7. FNE DNS pinning enforces validated IP, SNI, rejectUnauthorized, and blocks private DNS / 3xx redirects', async () => {
  // 7a. Direct pinnedHttpsPostJson verifies lookup pinning, SNI, TLS enforcement, and 3xx rejection
  let capturedOpts: Record<string, unknown> = {};
  let resolvedPinned: { addr?: string; fam?: number; all?: unknown } = {};
  let nextStatus = 200;

  const httpsStub = mock.method(
    https,
    'request',
    ((options: unknown, cb: (res: unknown) => void) => {
      capturedOpts = options as Record<string, unknown>;
      const lookupFn = capturedOpts.lookup as (
        host: string,
        opts: { all?: boolean },
        callback: (err: Error | null, addr: unknown, fam?: number) => void,
      ) => void;
      lookupFn('api.dgi-pin.test', {}, (_err, addr, fam) => {
        resolvedPinned = { addr: String(addr), fam };
      });
      lookupFn('api.dgi-pin.test', { all: true }, (_err, addrs) => {
        resolvedPinned.all = addrs;
      });

      const reqObj = new EventEmitter() as EventEmitter & {
        write: () => void;
        end: () => void;
        destroy: (err?: Error) => void;
      };
      reqObj.write = () => {};
      reqObj.destroy = () => {};
      reqObj.end = () => {
        const resObj = new EventEmitter() as EventEmitter & {
          statusCode: number;
          resume: () => void;
        };
        resObj.statusCode = nextStatus;
        resObj.resume = () => {};
        cb(resObj);
        if (nextStatus === 200) {
          resObj.emit('data', Buffer.from(JSON.stringify({ reference: 'DGI-PINNED-1' })));
          resObj.emit('end');
        }
      };
      return reqObj;
    }) as unknown as typeof https.request,
  );

  try {
    const okRes = await pinnedHttpsPostJson({
      url: new URL('https://api.dgi-pin.test/ws/invoices'),
      pinnedAddress: '93.184.216.34',
      pinnedFamily: 4,
      headers: { 'Content-Type': 'application/json' },
      body: '{"ok":true}',
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.ok, true);
    assert.equal(capturedOpts.servername, 'api.dgi-pin.test');
    assert.equal(capturedOpts.rejectUnauthorized, true);
    assert.equal(resolvedPinned.addr, '93.184.216.34');
    assert.equal(resolvedPinned.fam, 4);
    assert.deepEqual(resolvedPinned.all, [{ address: '93.184.216.34', family: 4 }]);

    nextStatus = 302;
    await assert.rejects(
      pinnedHttpsPostJson({
        url: new URL('https://api.dgi-pin.test/ws/invoices'),
        pinnedAddress: '93.184.216.34',
        pinnedFamily: 4,
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
      /Redirection HTTP refusée/,
    );
  } finally {
    httpsStub.mock.restore();
  }

  // 7b. DNS rebinding to private IP during dispatch keeps FNE invoice PENDING_SYNC with security error
  await updateFneSettings(ownerAuth, {
    fneEnabled: true,
    fneMode: 'PRODUCTION',
    fneNcc: '2401928K',
    fneTaxRegime: 'RNI',
    fneEstablishment: 'Le Sillage',
    fnePointOfSale: 'CAISSE-01',
    fneApiUrl: 'https://rebind.dgi-security.test/ws/invoices',
    fneApiKey: 'secret-key-pin-test',
  });

  const dnsStub = mock.method(dns, 'lookup', async () => [
    { address: '10.0.0.15', family: 4 },
  ]);
  try {
    const inv = await certifyFneInvoice(ownerAuth, {
      sourceType: 'MANUAL',
      clientType: 'B2C',
      clientName: 'Client Rebind Guard',
      items: [{ description: 'Menu Sécurité', quantity: 1, unitPriceHtXof: 10000 }],
    });
    assert.equal(inv.status, 'PENDING_SYNC');
    assert.match(inv.lastError, /raisons de sécurité/i);
  } finally {
    dnsStub.mock.restore();
  }
});
