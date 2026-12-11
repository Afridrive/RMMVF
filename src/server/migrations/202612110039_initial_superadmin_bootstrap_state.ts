
import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

const TABLE = 'superadmin_bootstrap_state';
const STATE_KEY = 'initial-superadmin';
const POLICY = 'bootstrap_runtime_access';

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable(TABLE))) {
    await knex.schema.createTable(TABLE, (table) => {
      table.string('singleton_key').primary();
      table.string('completed_at').nullable();
      table.string('super_admin_user_id').nullable().unique();
      table.string('created_at').notNullable();
    });
  }

  await knex(TABLE)
    .insert({
      singleton_key: STATE_KEY,
      completed_at: null,
      super_admin_user_id: null,
      created_at: new Date().toISOString(),
    })
    .onConflict('singleton_key')
    .ignore();

  if (getDbClientType(knex) !== 'pg') return;

  await knex.raw(`ALTER TABLE "${TABLE}" ENABLE ROW LEVEL SECURITY`);
  await knex.raw(`ALTER TABLE "${TABLE}" FORCE ROW LEVEL SECURITY`);
  await knex.raw(`DROP POLICY IF EXISTS ${POLICY} ON "${TABLE}"`);
  await knex.raw(`REVOKE ALL PRIVILEGES ON TABLE "${TABLE}" FROM PUBLIC`);

  await knex.raw(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL PRIVILEGES ON TABLE "${TABLE}" FROM anon;
      END IF;

      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL PRIVILEGES ON TABLE "${TABLE}" FROM authenticated;
      END IF;

      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        REVOKE ALL PRIVILEGES ON TABLE "${TABLE}" FROM service_role;
      END IF;

      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE
          ON TABLE "${TABLE}" TO restomax_runtime;

        CREATE POLICY ${POLICY} ON "${TABLE}"
          FOR ALL TO restomax_runtime
          USING (true)
          WITH CHECK (true);
      END IF;
    END
    $$;
  `);
}

/**
 * Le bootstrap est irréversible dès que le premier Super-admin
 * est activé. Un rollback ne doit jamais pouvoir rouvrir
 * la procédure en supprimant son état permanent.
 */
export async function down(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable(TABLE))) return;

  const state = await knex(TABLE)
    .where({ singleton_key: STATE_KEY })
    .first('completed_at', 'super_admin_user_id');

  if (state?.completed_at || state?.super_admin_user_id) {
    throw new Error(
      'Rollback interdit : le bootstrap du premier Super-admin est terminé. ' +
      'La fermeture permanente de cette procédure doit être conservée.',
    );
  }

  await knex.schema.dropTableIfExists(TABLE);
}
