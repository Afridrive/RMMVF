import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';

import { createExpressApp } from '../server/app.ts';
import {
  createKnexInstance,
  runKnexMigrationsWithLock,
  runWithBypassRls,
  setKnexInstance,
  withTransaction,
} from '../server/knex.ts';
import { generateSecureTokenCode, hashAuthToken } from '../server/services/authService.ts';

const databaseUrl = process.env.RLS_TEST_DATABASE_URL || '';
const adminDatabaseUrl = process.env.ADMIN_DATABASE_URL || '';

function assertLocalTestDatabase(rawUrl: string, label: string) {
  const parsed = new URL(rawUrl);
  assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) &&
      parsed.pathname.replace(/^\/+/, '') === 'restomax_test',
    `${label} doit cibler localhost/restomax_test. Toute autre base est refusée.`,
  );
}

test(
  'Owner activation PostgreSQL: pending state, secret-free HTTP, hash, 30m expiry, atomic activation, lifecycle and login',
  { skip: !databaseUrl || !adminDatabaseUrl ? 'PostgreSQL test databases not configured' : false },
  async (t) => {
    assertLocalTestDatabase(databaseUrl, 'RLS_TEST_DATABASE_URL');
    assertLocalTestDatabase(adminDatabaseUrl, 'ADMIN_DATABASE_URL');

    const adminDb = createKnexInstance({ postgresUrl: adminDatabaseUrl });
    const runtimeDb = createKnexInstance({ postgresUrl: databaseUrl });
    let server: http.Server | undefined;
    let baseUrl = '';

    const now = () => new Date().toISOString();
    const id = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;

    try {
      await runKnexMigrationsWithLock(adminDb);
      await adminDb.raw('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restomax_runtime');
      await adminDb.raw('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restomax_runtime');
      await adminDb.raw('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO restomax_runtime');
      setKnexInstance(runtimeDb);

      const app = createExpressApp();
      server = http.createServer(app);
      await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
      const address = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${address.port}`;

      const request = async (path: string, options: { method?: string; token?: string; body?: unknown } = {}) => {
        const headers: Record<string, string> = {};
        if (options.body !== undefined) headers['content-type'] = 'application/json';
        if (options.token) headers.authorization = `Bearer ${options.token}`;
        const response = await fetch(`${baseUrl}${path}`, {
          method: options.method || 'GET',
          headers,
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        });
        return { status: response.status, data: await response.json().catch(() => ({})) as Record<string, any> };
      };

      const fixture = async (options: { userStatus?: string; restaurantStatus?: string; deleted?: boolean } = {}) => {
        const suffix = randomUUID().replaceAll('-', '');
        const restaurantId = `own_rest_${suffix}`;
        const userId = `own_user_${suffix}`;
        const memberId = `own_mem_${suffix}`;
        const tableId = `own_tbl_${suffix}`;
        const qrToken = generateSecureTokenCode();
        const email = `owner-${suffix}@restomax.invalid`;
        const rawToken = generateSecureTokenCode();
        const timestamp = now();
        await runWithBypassRls(() => withTransaction(async (trx) => {
          await trx('tenants').insert({
            id: restaurantId, name: 'Owner Activation Test', slug: `owner-${suffix}`,
            email, status: options.restaurantStatus || 'ACTIVE', created_at: timestamp,
          });
          await trx('restaurants').insert({
            id: restaurantId, name: 'Owner Activation Test', slug: `owner-${suffix}`,
            email, phone: '', city: 'Abidjan', status: options.restaurantStatus || 'ACTIVE',
            deleted_at: options.deleted ? timestamp : null,
            owner_activation_pending: true,
            storefront_enabled: 1, reservation_enabled: 1, delivery_enabled: 0,
            created_at: timestamp,
          });
          await trx('users').insert({
            id: userId, tenant_id: restaurantId, email, password_hash: '!',
            full_name: 'Owner Activation Test', phone: null, role: 'OWNER',
            global_role: 'USER', permissions_json: '[]', status: options.userStatus || 'ACTIVE',
            token_version: 1, activation_pending: 1, email_verified: 0,
            email_verified_at: null, invited_at: timestamp, activated_at: null,
            created_at: timestamp,
          });
          await trx('restaurant_members').insert({
            id: memberId, restaurant_id: restaurantId, user_id: userId,
            role: 'OWNER', custom_permissions_json: '[]', status: 'PENDING',
            created_at: timestamp,
          });
          await trx('dining_tables').insert({
            id: tableId, restaurant_id: restaurantId, label: 'Table test', zone: 'Salle',
            capacity: 2, status: 'AVAILABLE',
          });
          await trx('qr_codes').insert({
            id: id('qr'), restaurant_id: restaurantId, table_id: tableId,
            token: qrToken, version: 1, status: 'ACTIVE', created_at: timestamp,
          });
          await trx('auth_tokens').insert({
            id: id('atok'), user_id: userId, email,
            token_hash: hashAuthToken(rawToken), token_type: 'OWNER_ACTIVATION',
            expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
            used_at: null, created_at: timestamp,
          });
        }, runtimeDb));
        return { restaurantId, userId, memberId, tableId, qrToken, email, rawToken };
      };

      const superadminEmail = `owner-activation-admin-${randomUUID()}@restomax.invalid`;
      const superadminPassword = 'Owner-Activation-Admin-2026!';
      const superadminId = id('usr');
      const timestamp = now();
      await withTransaction(async (trx) => {
        await trx('plans').insert({
          id: id('plan'), code: 'OWNER_ACTIVATION_TEST', name: 'Owner Activation Test',
          tagline: '', price_monthly_xof: 1000, price_yearly_xof: 10000,
          trial_days: 14, max_tables: 10, max_staff: 5, max_menu_items: 50,
          is_demo_pricing: 1, is_featured: 0, features_json: '[]', active: 1,
          created_at: timestamp,
        });
      }, adminDb);
      await runWithBypassRls(() => withTransaction(async (trx) => {
        await trx('users').insert({
          id: superadminId, tenant_id: null, email: superadminEmail,
          password_hash: bcrypt.hashSync(superadminPassword, 10),
          full_name: 'Test Super Admin', phone: null, role: 'OWNER',
          global_role: 'SUPER_ADMIN', permissions_json: '[]', status: 'ACTIVE',
          token_version: 1, activation_pending: 0, email_verified: 1,
          email_verified_at: timestamp, created_at: timestamp,
        });
      }, runtimeDb));

      const adminLogin = await request('/api/auth/login', {
        method: 'POST', body: { email: superadminEmail, password: superadminPassword },
      });
      assert.equal(adminLogin.status, 200);
      const adminToken = String(adminLogin.data.token);

      let createdRestaurantId = '';
      let createdOwnerEmail = '';
      let createdRawTokenHash = '';
      await t.test('1. Super-admin creation leaves the owner pending', async () => {
        createdOwnerEmail = `new-owner-${randomUUID()}@restomax.invalid`;
        const response = await request('/api/superadmin/restaurants', {
          method: 'POST', token: adminToken,
          body: {
            name: 'Restaurant Owner Activation Test',
            city: 'Abidjan',
            ownerName: 'Owner Pending Test',
            ownerEmail: createdOwnerEmail,
            planCode: 'OWNER_ACTIVATION_TEST',
          },
        });
        assert.equal(response.status, 201);
        createdRestaurantId = String(response.data.id);
        const owner = await runWithBypassRls(() => withTransaction((trx) => trx('users').where({ email: createdOwnerEmail }).first(
          'id', 'status', 'activation_pending', 'email_verified', 'password_hash',
        ), runtimeDb));
        assert.ok(owner);
        assert.equal(owner.status, 'ACTIVE');
        assert.equal(Number(owner.activation_pending), 1);
        assert.equal(Number(owner.email_verified), 0);
        assert.equal(owner.password_hash, '!');
        const restaurantGate = await runWithBypassRls(() => withTransaction((trx) => trx('restaurants').where({ id: createdRestaurantId }).first('owner_activation_pending'), runtimeDb));
        assert.equal(Boolean(restaurantGate.owner_activation_pending), true);
        const membership = await runWithBypassRls(() => withTransaction((trx) => trx('restaurant_members')
          .where({ user_id: owner.id, restaurant_id: createdRestaurantId }).first('status'), runtimeDb));
        assert.equal(membership.status, 'PENDING');
      });

      await t.test('2. Creation response contains no password, raw token or preview', async () => {
        const response = await request('/api/superadmin/restaurants', {
          method: 'POST', token: adminToken,
          body: {
            name: 'Restaurant Secret-Free Test',
            city: 'Abidjan',
            ownerName: 'Owner Secret-Free',
            ownerEmail: `secret-free-${randomUUID()}@restomax.invalid`,
            planCode: 'OWNER_ACTIVATION_TEST',
          },
        });
        assert.equal(response.status, 201);
        for (const forbidden of ['password', 'tempPassword', 'token', 'tokenCode', 'previewResetToken', 'previewActivationToken']) {
          assert.equal(Object.hasOwn(response.data, forbidden), false, `Response leaked ${forbidden}`);
        }
      });

      await t.test('3. Only a SHA-256 token hash is persisted', async () => {
        const tokenRow = await runWithBypassRls(() => withTransaction((trx) => trx('auth_tokens')
          .where({ token_type: 'OWNER_ACTIVATION' })
          .whereIn('user_id', trx('users').select('id').where({ email: createdOwnerEmail }))
          .first('token_hash', 'token_type'), runtimeDb));
        assert.ok(tokenRow);
        assert.equal(tokenRow.token_type, 'OWNER_ACTIVATION');
        assert.match(tokenRow.token_hash, /^[a-f0-9]{64}$/);
        createdRawTokenHash = tokenRow.token_hash;
      });

      await t.test('4. The owner invitation expires after 30 minutes', async () => {
        const row = await runWithBypassRls(() => withTransaction((trx) => trx('auth_tokens')
          .where({ token_hash: createdRawTokenHash }).first('created_at', 'expires_at'), runtimeDb));
        const duration = new Date(row.expires_at).getTime() - new Date(row.created_at).getTime();
        assert.ok(duration >= 29 * 60_000 && duration <= 31 * 60_000, `Unexpected expiry duration: ${duration}`);
      });

      const valid = await fixture();
      await t.test('5. Valid activation confirms email and sets the personal password', async () => {
        const validation = await request(`/api/auth/owner-activation/validate?token=${encodeURIComponent(valid.rawToken)}`);
        assert.equal(validation.status, 200);
        assert.equal(validation.data.valid, true);
        assert.equal(validation.data.email, valid.email);
        assert.equal(Object.hasOwn(validation.data, 'token'), false);
        const pendingQr = await request(`/api/public/qr/${valid.qrToken}`);
        assert.ok([403, 404].includes(pendingQr.status));
        const pendingQrImage = await request(`/api/public/qr-image/${valid.qrToken}`);
        assert.ok([403, 404].includes(pendingQrImage.status));
        const pendingStorefront = await request(`/api/public/store/owner-${valid.restaurantId.slice('own_rest_'.length)}`);
        assert.ok([403, 404].includes(pendingStorefront.status));
        const pendingQrOrder = await request(`/api/public/qr/${valid.qrToken}/orders`, {
          method: 'POST',
          body: { items: [{ menuItemId: 'not-yet-created', quantity: 1 }], customerName: 'Pending Owner Test' },
        });
        assert.equal(pendingQrOrder.status, 403);
        const pendingStoreOrder = await request(`/api/public/store/owner-${valid.restaurantId.slice('own_rest_'.length)}/orders`, {
          method: 'POST',
          body: { orderType: 'TAKEAWAY', items: [{ menuItemId: 'not-yet-created', quantity: 1 }], customerName: 'Pending Owner Test' },
        });
        assert.equal(pendingStoreOrder.status, 403);
        const publicReservationDirectory = await request('/api/public/reservations/restaurants');
        assert.equal(publicReservationDirectory.status, 200);
        assert.equal(
          (publicReservationDirectory.data.restaurants as Array<{ id: string }>).some((row) => row.id === valid.restaurantId),
          false,
          'Pending-owner restaurants must not appear in the public reservation directory',
        );
        const pendingPublicReservation = await request('/api/public/reservations', {
          method: 'POST',
          body: {
            restaurantId: valid.restaurantId,
            customerName: 'Pending Reservation Test',
            customerPhone: '+2250700000000',
            customerEmail: 'pending-reservation@restomax.invalid',
            partySize: 2,
            reservedAt: new Date(Date.now() + 86_400_000).toISOString(),
          },
        });
        assert.equal(pendingPublicReservation.status, 404);
        const pendingReservationCheckout = await request('/api/public/reservations/checkout', {
          method: 'POST',
          body: {
            restaurantId: valid.restaurantId,
            customerName: 'Pending Reservation Test',
            customerPhone: '+2250700000000',
            customerEmail: 'pending-reservation@restomax.invalid',
            partySize: 2,
            reservedAt: new Date(Date.now() + 86_400_000).toISOString(),
            paymentMethod: 'WAVE',
          },
        });
        assert.equal(pendingReservationCheckout.status, 404);
        const response = await request('/api/auth/owner-activation/activate', {
          method: 'POST',
          body: { token: valid.rawToken, newPassword: 'Personal-Owner-2026!', confirmPassword: 'Personal-Owner-2026!' },
        });
        assert.equal(response.status, 200);
        assert.equal(response.data.activated, true);
        assert.equal(response.data.loginRequired, true);
        assert.equal(Object.hasOwn(response.data, 'token'), false);
        assert.equal(Object.hasOwn(response.data, 'session'), false);
        const owner = await runWithBypassRls(() => withTransaction((trx) => trx('users').where({ id: valid.userId }).first(
          'activation_pending', 'email_verified', 'activated_at', 'password_hash', 'status',
        ), runtimeDb));
        assert.equal(Number(owner.activation_pending), 0);
        assert.equal(Number(owner.email_verified), 1);
        assert.ok(owner.activated_at);
        const restaurantGate = await runWithBypassRls(() => withTransaction((trx) => trx('restaurants').where({ id: valid.restaurantId }).first('owner_activation_pending'), runtimeDb));
        assert.equal(Boolean(restaurantGate.owner_activation_pending), false);
        assert.notEqual(owner.password_hash, '!');
        const member = await runWithBypassRls(() => withTransaction((trx) => trx('restaurant_members').where({ user_id: valid.userId }).first('status'), runtimeDb));
        assert.equal(member.status, 'ACTIVE');
        const activeQr = await request(`/api/public/qr/${valid.qrToken}`);
        assert.equal(activeQr.status, 200);
        const activeStorefront = await request(`/api/public/store/owner-${valid.restaurantId.slice('own_rest_'.length)}`);
        assert.equal(activeStorefront.status, 200);
      });

      await t.test('6. Invalid, expired and consumed tokens are rejected', async () => {
        const invalid = await request('/api/auth/owner-activation/validate?token=not-a-real-token');
        assert.equal(invalid.status, 200);
        assert.equal(invalid.data.valid, false);
        const expired = await fixture();
        await runWithBypassRls(() => withTransaction((trx) => trx('auth_tokens')
          .where({ token_hash: hashAuthToken(expired.rawToken) })
          .update({ expires_at: new Date(Date.now() - 60_000).toISOString() }), runtimeDb));
        const expiredResult = await request(`/api/auth/owner-activation/validate?token=${encodeURIComponent(expired.rawToken)}`);
        assert.equal(expiredResult.data.valid, false);
        assert.equal(expiredResult.data.reason, 'EXPIRED');
        const consumed = await fixture();
        await runWithBypassRls(() => withTransaction((trx) => trx('auth_tokens')
          .where({ token_hash: hashAuthToken(consumed.rawToken) })
          .update({ used_at: now() }), runtimeDb));
        const consumedResult = await request(`/api/auth/owner-activation/validate?token=${encodeURIComponent(consumed.rawToken)}`);
        assert.equal(consumedResult.data.valid, false);
        assert.equal(consumedResult.data.reason, 'USED');
      });

      await t.test('7. Suspended owners and suspended/deleted restaurants cannot activate', async () => {
        const suspendedUser = await fixture({ userStatus: 'SUSPENDED' });
        const userResult = await request('/api/auth/owner-activation/activate', {
          method: 'POST',
          body: { token: suspendedUser.rawToken, newPassword: 'Personal-Owner-2026!', confirmPassword: 'Personal-Owner-2026!' },
        });
        assert.equal(userResult.status, 403);
        const suspendedRestaurant = await fixture({ restaurantStatus: 'SUSPENDED' });
        const restaurantResult = await request('/api/auth/owner-activation/activate', {
          method: 'POST',
          body: { token: suspendedRestaurant.rawToken, newPassword: 'Personal-Owner-2026!', confirmPassword: 'Personal-Owner-2026!' },
        });
        assert.equal(restaurantResult.status, 403);
        const deletedRestaurant = await fixture({ restaurantStatus: 'DELETED', deleted: true });
        const deletedResult = await request('/api/auth/owner-activation/activate', {
          method: 'POST',
          body: { token: deletedRestaurant.rawToken, newPassword: 'Personal-Owner-2026!', confirmPassword: 'Personal-Owner-2026!' },
        });
        assert.equal(deletedResult.status, 403);
      });

      await t.test('8. Concurrent activations produce exactly one success', async () => {
        const concurrent = await fixture();
        const payload = { token: concurrent.rawToken, newPassword: 'Concurrent-Owner-2026!', confirmPassword: 'Concurrent-Owner-2026!' };
        const responses = await Promise.all([
          request('/api/auth/owner-activation/activate', { method: 'POST', body: payload }),
          request('/api/auth/owner-activation/activate', { method: 'POST', body: payload }),
        ]);
        assert.equal(responses.filter((r) => r.status === 200).length, 1);
        assert.equal(responses.filter((r) => r.status >= 400).length, 1);
      });

      await t.test('9. Successful activation invalidates all sibling invitations', async () => {
        const sibling = await fixture();
        const siblingRaw = generateSecureTokenCode();
        await runWithBypassRls(() => withTransaction((trx) => trx('auth_tokens').insert({
          id: id('atok'), user_id: sibling.userId, email: sibling.email,
          token_hash: hashAuthToken(siblingRaw), token_type: 'OWNER_ACTIVATION',
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          used_at: null, created_at: now(),
        }), runtimeDb));
        const response = await request('/api/auth/owner-activation/activate', {
          method: 'POST',
          body: { token: sibling.rawToken, newPassword: 'Sibling-Owner-2026!', confirmPassword: 'Sibling-Owner-2026!' },
        });
        assert.equal(response.status, 200);
        const tokens = await runWithBypassRls(() => withTransaction((trx) => trx('auth_tokens')
          .where({ user_id: sibling.userId, token_type: 'OWNER_ACTIVATION' }).select('used_at'), runtimeDb));
        assert.equal(tokens.length, 2);
        assert.ok(tokens.every((row) => row.used_at));
      });

      await t.test('10. The activated owner can log in through the real authService.login route', async () => {
        const login = await request('/api/auth/login', {
          method: 'POST',
          body: { email: valid.email, password: 'Personal-Owner-2026!' },
        });
        assert.equal(login.status, 200);
        assert.ok(login.data.token);
        assert.equal(login.data.user.emailVerified, true);
        assert.equal(login.data.user.role, 'OWNER');
      });

      await t.test('11. Resending an owner invitation rotates the token without exposing it', async () => {
        const pending = await fixture();
        const resendPath = `/api/superadmin/restaurants/${pending.restaurantId}/resend-owner-invitation`;
        const [response, concurrentResponse] = await Promise.all([
          request(resendPath, { method: 'POST', token: adminToken }),
          request(resendPath, { method: 'POST', token: adminToken }),
        ]);
        assert.equal(response.status, 200);
        assert.equal(concurrentResponse.status, 200);
        assert.equal(response.data.ownerActivation, 'PENDING');
        for (const forbidden of ['password', 'tempPassword', 'token', 'tokenCode', 'previewActivationToken']) {
          assert.equal(Object.hasOwn(response.data, forbidden), false, `Resend response leaked ${forbidden}`);
          assert.equal(Object.hasOwn(concurrentResponse.data, forbidden), false, `Concurrent resend response leaked ${forbidden}`);
        }
        const oldValidation = await request(`/api/auth/owner-activation/validate?token=${encodeURIComponent(pending.rawToken)}`);
        assert.equal(oldValidation.data.valid, false);
        assert.equal(oldValidation.data.reason, 'USED');
        const rows = await runWithBypassRls(() => withTransaction((trx) => trx('auth_tokens')
          .where({ user_id: pending.userId, token_type: 'OWNER_ACTIVATION' })
          .select('used_at', 'expires_at'), runtimeDb));
        assert.equal(rows.length, 3);
        assert.equal(rows.filter((row) => row.used_at).length, 2);
        assert.equal(rows.filter((row) => !row.used_at).length, 1);
        const activeToken = rows.find((row) => !row.used_at)!;
        const duration = new Date(activeToken.expires_at).getTime() - Date.now();
        assert.ok(duration > 29 * 60_000 && duration <= 30 * 60_000);
      });

      await t.test('12. PostgreSQL serializes concurrent accounting reversals to one journal entry', async () => {
        const ownerLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { email: valid.email, password: 'Personal-Owner-2026!' },
        });
        assert.equal(ownerLogin.status, 200);
        const ownerToken = String(ownerLogin.data.token);
        const workspace = await request('/api/restaurant/accounting', { token: ownerToken });
        assert.equal(workspace.status, 200);
        const accounts = workspace.data.accounts as Array<{ id: string; code: string }>;
        const cash = accounts.find((account) => account.code === '571');
        const revenue = accounts.find((account) => account.code === '701');
        assert.ok(cash?.id);
        assert.ok(revenue?.id);
        const posted = await request('/api/restaurant/accounting/entries', {
          method: 'POST',
          token: ownerToken,
          body: {
            entryDate: new Date().toISOString().slice(0, 10),
            journalCode: 'OD',
            description: 'Test PostgreSQL concurrence contre-passation',
            lines: [
              { accountId: cash.id, debitXof: 1250, creditXof: 0 },
              { accountId: revenue.id, debitXof: 0, creditXof: 1250 },
            ],
          },
        });
        assert.equal(posted.status, 201);
        const entryId = String(posted.data.entry.id);
        const reversals = await Promise.all([
          request(`/api/restaurant/accounting/entries/${entryId}/reverse`, { method: 'POST', token: ownerToken }),
          request(`/api/restaurant/accounting/entries/${entryId}/reverse`, { method: 'POST', token: ownerToken }),
        ]);
        assert.equal(reversals.filter((result) => result.status === 201).length, 1);
        assert.equal(reversals.filter((result) => result.status === 409).length, 1);
        const reversalRows = await runWithBypassRls(() => withTransaction((trx) => trx('accounting_entries')
          .where({ restaurant_id: valid.restaurantId, source_type: 'REVERSAL', source_id: entryId })
          .select('id'), runtimeDb));
        assert.equal(reversalRows.length, 1);
      });
    } finally {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      setKnexInstance(null);
      await runtimeDb.destroy();
      await adminDb.destroy();
    }
  },
);
