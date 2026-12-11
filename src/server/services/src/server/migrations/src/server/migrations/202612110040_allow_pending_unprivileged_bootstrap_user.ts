
import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Autorise un compte sans tenant à rester temporairement sans privilèges
 * pendant la procédure d'activation du premier Super-admin.
 *
 * Le rôle SUPER_ADMIN ne sera attribué qu'après validation du jeton e-mail.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('users'))) return;
  if (!(await knex.schema.hasColumn('users', 'activation_pending'))) return;

  if (getDbClientType(knex) !== 'pg') return;

  await knex.raw(`
    ALTER TABLE users
    DROP CONSTRAINT IF EXISTS chk_users_tenant_required
  `);

  await knex.raw(`
    ALTER TABLE users
    ADD CONSTRAINT chk_users_tenant_required
    CHECK (
      global_role = 'SUPER_ADMIN'
      OR tenant_id IS NOT NULL
      OR activation_pending = 1
    )
  `);
}

export async function down(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('users'))) return;
  if (getDbClientType(knex) !== 'pg') return;

  await knex.raw(`
    ALTER TABLE users
    DROP CONSTRAINT IF EXISTS chk_users_tenant_required
  `);

  await knex.raw(`
    ALTER TABLE users
    ADD CONSTRAINT chk_users_tenant_required
    CHECK (
      global_role = 'SUPER_ADMIN'
      OR tenant_id IS NOT NULL
    )
  `);
}
