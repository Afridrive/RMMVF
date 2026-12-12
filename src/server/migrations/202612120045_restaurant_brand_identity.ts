import type { Knex } from 'knex';

/** Persists the restaurant brand identity used across menus and print assets. */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('restaurants'))) return;
  const hasLogoUrl = await knex.schema.hasColumn('restaurants', 'logo_url');
  const hasSlogan = await knex.schema.hasColumn('restaurants', 'slogan');
  if (!hasLogoUrl || !hasSlogan) {
    await knex.schema.alterTable('restaurants', (table) => {
      if (!hasLogoUrl) table.text('logo_url').nullable();
      if (!hasSlogan) table.string('slogan', 180).notNullable().defaultTo('');
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('restaurants'))) return;
  const hasLogoUrl = await knex.schema.hasColumn('restaurants', 'logo_url');
  const hasSlogan = await knex.schema.hasColumn('restaurants', 'slogan');
  if (hasLogoUrl || hasSlogan) {
    await knex.schema.alterTable('restaurants', (table) => {
      if (hasLogoUrl) table.dropColumn('logo_url');
      if (hasSlogan) table.dropColumn('slogan');
    });
  }
}
