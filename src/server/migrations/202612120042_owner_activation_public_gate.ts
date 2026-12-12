import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasColumn('restaurants', 'owner_activation_pending'))) {
    await knex.schema.alterTable('restaurants', (table) => {
      table.boolean('owner_activation_pending').notNullable().defaultTo(false);
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex.schema.hasColumn('restaurants', 'owner_activation_pending')) {
    await knex.schema.alterTable('restaurants', (table) => {
      table.dropColumn('owner_activation_pending');
    });
  }
}
