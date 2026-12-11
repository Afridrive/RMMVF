
import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

const CONSTRAINT = 'chk_users_tenant_required';

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('users'))) {
    throw new Error('Migration bootstrap impossible : table users absente.');
  }

  if (!(await knex.schema.hasColumn('users', 'activation_pending'))) {
    throw new Error(
      'Migration bootstrap impossible : colonne users.activation_pending absente.',
    );
  }

  if (getDbClientType(knex) !== 'pg') return;

  await knex.raw(`
    ALTER TABLE users
    DROP CONSTRAINT IF EXISTS ${CONSTRAINT}
  `);

  await knex.raw(`
    ALTER TABLE users
    ADD CONSTRAINT ${CONSTRAINT}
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

  const pending = await knex('users')
    .whereNull('tenant_id')
    .whereNot('global_role', 'SUPER_ADMIN')
    .where('activation_pending', 1)
    .count({ total: '*' })
    .first();

  if (Number(pending?.total ?? 0) > 0) {
    throw new Error(
      'Rollback refusé : un compte bootstrap sans tenant est encore en attente.',
    );
  }

  await knex.raw(`
    ALTER TABLE users
    DROP CONSTRAINT IF EXISTS ${CONSTRAINT}
  `);

  await knex.raw(`
    ALTER TABLE users
    ADD CONSTRAINT ${CONSTRAINT}
    CHECK (
      global_role = 'SUPER_ADMIN'
      OR tenant_id IS NOT NULL
    )
  `);
}
