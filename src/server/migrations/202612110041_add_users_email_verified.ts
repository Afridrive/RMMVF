
import type { Knex } from 'knex';

/**
 * Ajoute le statut de vérification e-mail aux comptes existants.
 * Les comptes déjà présents restent non vérifiés par défaut.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('users'))) return;

  if (!(await knex.schema.hasColumn('users', 'email_verified'))) {
    await knex.schema.alterTable('users', (table) => {
      table.integer('email_verified').notNullable().defaultTo(0);
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('users'))) return;

  if (await knex.schema.hasColumn('users', 'email_verified')) {
    await knex.schema.alterTable('users', (table) => {
      table.dropColumn('email_verified');
    });
  }
}
