
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import {
  createKnexInstance,
  runKnexMigrationsWithLock,
  runWithBypassRls,
  setKnexInstance,
  withTransaction,
} from '../server/knex.ts';

import {
  generateSecureTokenCode,
  hashAuthToken,
} from '../server/services/authService.ts';

import {
  activateInitialSuperAdmin,
  validateInitialSuperAdminActivation,
} from '../server/services/superadminBootstrapService.ts';

const databaseUrl = process.env.RLS_TEST_DATABASE_URL || '';
const adminDatabaseUrl = process.env.ADMIN_DATABASE_URL || '';

const BOOTSTRAP_EMAIL = 'pozytyf@gmail.com';
const STATE_KEY = 'initial-superadmin';
const TEST_USER_ID = `bootstrap_test_${randomUUID().replaceAll('-', '')}`;

function assertLocalTestDatabase(rawUrl: string, label: string): void {
  const parsed = new URL(rawUrl);
  const databaseName = parsed.pathname.replace(/^\/+/, '');

  assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) &&
      databaseName === 'restomax_test',
    `${label} doit pointer vers la base locale restomax_test. Test refusé pour toute autre base.`,
  );
}

test(
  'Bootstrap Super-admin : expiration, rejeu, concurrence, mauvais compte et fermeture définitive',
  {
    skip:
      !databaseUrl || !adminDatabaseUrl
        ? 'Bases PostgreSQL de test non configurées'
        : false,
  },
  async (t) => {
    assertLocalTestDatabase(databaseUrl, 'RLS_TEST_DATABASE_URL');
    assertLocalTestDatabase(adminDatabaseUrl, 'ADMIN_DATABASE_URL');

    const adminDb = createKnexInstance({
      postgresUrl: adminDatabaseUrl,
    });

    const runtimeDb = createKnexInstance({
      postgresUrl: databaseUrl,
    });

    const now = () => new Date().toISOString();

    try {
      await runKnexMigrationsWithLock(adminDb);

      await adminDb.raw(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restomax_runtime',
      );

      await adminDb.raw(
        'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restomax_runtime',
      );

      setKnexInstance(runtimeDb);

      const existing = await runWithBypassRls(() =>
        withTransaction(
          async (trx) =>
            trx('users')
              .where({ email: BOOTSTRAP_EMAIL })
              .first('id'),
          runtimeDb,
        ),
      );

      if (existing && existing.id !== TEST_USER_ID) {
        assert.fail(
          'Un compte préexistant utilise déjà l’adresse de bootstrap. Test interrompu sans le modifier.',
        );
      }

      const prepareFixture = async (options?: {
        userEmail?: string;
        tokenEmail?: string;
        expiresAt?: string;
        completed?: boolean;
      }) => {
        const userEmail = options?.userEmail || BOOTSTRAP_EMAIL;
        const tokenEmail = options?.tokenEmail || BOOTSTRAP_EMAIL;
        const expiresAt =
          options?.expiresAt ||
          new Date(Date.now() + 10 * 60 * 1000).toISOString();

        const rawToken = generateSecureTokenCode();
        const timestamp = now();

        await runWithBypassRls(() =>
          withTransaction(async (trx) => {
            await trx('superadmin_bootstrap_state')
              .where({ singleton_key: STATE_KEY })
              .update({
                completed_at: null,
                super_admin_user_id: null,
              });

            await trx('auth_tokens')
              .where({
                user_id: TEST_USER_ID,
                token_type: 'SUPERADMIN_BOOTSTRAP',
              })
              .delete();

            const user = await trx('users')
              .where({ id: TEST_USER_ID })
              .first('id');

            const userData = {
              tenant_id: null,
              email: userEmail,
              password_hash: 'test-only-not-a-login-password',
              full_name: 'Test Bootstrap Super-admin',
              phone: null,
              role: 'OWNER',
              global_role: 'USER',
              permissions_json: '[]',
              status: 'ACTIVE',
              token_version: 1,
              activation_pending: 1,
              email_verified: 0,
              email_verified_at: null,
              invited_at: timestamp,
              activated_at: null,
              updated_at: timestamp,
            };

            if (user) {
              await trx('users')
                .where({ id: TEST_USER_ID })
                .update(userData);
            } else {
              await trx('users').insert({
                id: TEST_USER_ID,
                ...userData,
                created_at: timestamp,
              });
            }

            await trx('auth_tokens').insert({
              id: `bootstrap_token_${randomUUID().replaceAll('-', '')}`,
              user_id: TEST_USER_ID,
              email: tokenEmail,
              token_hash: hashAuthToken(rawToken),
              token_type: 'SUPERADMIN_BOOTSTRAP',
              expires_at: expiresAt,
              used_at: null,
              created_at: timestamp,
            });

            if (options?.completed) {
              await trx('superadmin_bootstrap_state')
                .where({ singleton_key: STATE_KEY })
                .update({
                  completed_at: timestamp,
                  super_admin_user_id: TEST_USER_ID,
                });
            }
          }, runtimeDb),
        );

        return rawToken;
      };

      const readUser = async () =>
        runWithBypassRls(() =>
          withTransaction(
            async (trx) =>
              trx('users')
                .where({ id: TEST_USER_ID })
                .first(
                  'email',
                  'global_role',
                  'role',
                  'activation_pending',
                  'email_verified',
                  'tenant_id',
                ),
            runtimeDb,
          ),
        );

      const resetFixture = async () => {
        await runWithBypassRls(() =>
          withTransaction(async (trx) => {
            await trx('auth_tokens')
              .where({
                user_id: TEST_USER_ID,
                token_type: 'SUPERADMIN_BOOTSTRAP',
              })
              .delete();

            await trx('users')
              .where({ id: TEST_USER_ID })
              .update({
                email: BOOTSTRAP_EMAIL,
                global_role: 'USER',
                role: 'OWNER',
                tenant_id: null,
                status: 'ACTIVE',
                activation_pending: 1,
                email_verified: 0,
                email_verified_at: null,
                activated_at: null,
                password_hash: 'test-only-not-a-login-password',
                token_version: runtimeDb.raw('token_version + 1'),
                updated_at: now(),
              });

            await trx('superadmin_bootstrap_state')
              .where({ singleton_key: STATE_KEY })
              .update({
                completed_at: null,
                super_admin_user_id: null,
              });
          }, runtimeDb),
        );
      };

      await t.test('1. Un jeton expiré ne permet aucune activation', async () => {
        try {
          const token = await prepareFixture({
            expiresAt: new Date(Date.now() - 60_000).toISOString(),
          });

          const validation =
            await validateInitialSuperAdminActivation(token);

          assert.equal(validation.valid, false);

          await assert.rejects(
            activateInitialSuperAdmin({
              token,
              newPassword: 'Bootstrap-Test-2026!',
            }),
          );

          const user = await readUser();

          assert.equal(user.global_role, 'USER');
          assert.equal(Number(user.activation_pending), 1);
        } finally {
          await resetFixture();
        }
      });

      await t.test(
        '2. Un jeton consommé ne peut pas être rejoué',
        async () => {
          try {
            const token = await prepareFixture();

            const validation =
              await validateInitialSuperAdminActivation(token);

            assert.equal(validation.valid, true);

            // La simple validation du lien ne donne aucun privilège.
            let user = await readUser();
            assert.equal(user.global_role, 'USER');
            assert.equal(Number(user.activation_pending), 1);

            await activateInitialSuperAdmin({
              token,
              newPassword: 'Bootstrap-Test-2026!',
            });

            user = await readUser();

            assert.equal(user.global_role, 'SUPER_ADMIN');
            assert.equal(Number(user.activation_pending), 0);
            assert.equal(Number(user.email_verified), 1);

            await assert.rejects(
              activateInitialSuperAdmin({
                token,
                newPassword: 'Another-Test-2026!',
              }),
            );
          } finally {
            await resetFixture();
          }
        },
      );

      await t.test(
        '3. Deux activations simultanées ne peuvent produire qu’un seul succès',
        async () => {
          try {
            const token = await prepareFixture();

            const results = await Promise.allSettled([
              activateInitialSuperAdmin({
                token,
                newPassword: 'Concurrent-Test-2026!',
              }),
              activateInitialSuperAdmin({
                token,
                newPassword: 'Concurrent-Test-2026!',
              }),
            ]);

            const successes = results.filter(
              (result) => result.status === 'fulfilled',
            );

            const failures = results.filter(
              (result) => result.status === 'rejected',
            );

            assert.equal(successes.length, 1);
            assert.equal(failures.length, 1);

            const user = await readUser();
            assert.equal(user.global_role, 'SUPER_ADMIN');

            const state = await runWithBypassRls(() =>
              withTransaction(
                async (trx) =>
                  trx('superadmin_bootstrap_state')
                    .where({ singleton_key: STATE_KEY })
                    .first('completed_at', 'super_admin_user_id'),
                runtimeDb,
              ),
            );

            assert.ok(state.completed_at);
            assert.equal(state.super_admin_user_id, TEST_USER_ID);
          } finally {
            await resetFixture();
          }
        },
      );

      await t.test(
        '4. Un jeton associé au mauvais compte est refusé',
        async () => {
          try {
            const token = await prepareFixture({
              userEmail: 'intrus@restomax.invalid',
              tokenEmail: BOOTSTRAP_EMAIL,
            });

            const validation =
              await validateInitialSuperAdminActivation(token);

            assert.equal(validation.valid, false);

            await assert.rejects(
              activateInitialSuperAdmin({
                token,
                newPassword: 'Wrong-Account-2026!',
              }),
            );

            const user = await readUser();

            assert.equal(user.global_role, 'USER');
            assert.equal(user.email, 'intrus@restomax.invalid');
          } finally {
            await resetFixture();
          }
        },
      );

      await t.test(
        '5. Une procédure terminée ne peut jamais être rouverte',
        async () => {
          try {
            const token = await prepareFixture({
              completed: true,
            });

            const validation =
              await validateInitialSuperAdminActivation(token);

            assert.equal(validation.valid, false);

            await assert.rejects(
              activateInitialSuperAdmin({
                token,
                newPassword: 'Closed-Bootstrap-2026!',
              }),
            );

            const user = await readUser();

            assert.equal(user.global_role, 'USER');
            assert.equal(Number(user.activation_pending), 1);
          } finally {
            await resetFixture();
          }
        },
      );
    } finally {
      setKnexInstance(null);
      await runtimeDb.destroy();
      await adminDb.destroy();
    }
  },
);
