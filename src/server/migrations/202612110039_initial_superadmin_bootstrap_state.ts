
import type { Knex } from 'knex';

/**
 * État permanent du provisioning du premier Super-admin.
 * Cette table ne contient aucun secret ni mot de passe.
 * La ligne singleton est verrouillée lors de l'activation
 * par le service de provisioning.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('superadmin_bootstrap_state'))) {
    await knex.schema.createTable('superadmin_bootstrap_state', (table) => {
      table.string('singleton_key').primary();
      table.string('completed_at').nullable();
      table.string('super_admin_user_id').nullable().unique();
      table.string('created_at').notNullable();
    });
  }

  await knex('superadmin_bootstrap_state')
    .insert({
      singleton_key: 'initial-superadmin',
      completed_at: null,
      super_admin_user_id: null,
      created_at: new Date().toISOString(),
    })
    .onConflict('singleton_key')
    .ignore();
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('superadmin_bootstrap_state');
}
