import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('cash_register_sessions'))) return;

  const duplicateOpenSession = await knex('cash_register_sessions')
    .select('restaurant_id')
    .where({ status: 'OPEN' })
    .groupBy('restaurant_id')
    .havingRaw('COUNT(*) > 1')
    .first();
  if (duplicateOpenSession) {
    throw new Error(
      'Cannot enforce one open cash-register session per restaurant: duplicate OPEN sessions must be reconciled first.',
    );
  }

  await knex.raw(
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_register_one_open_per_tenant ON cash_register_sessions (restaurant_id) WHERE status = 'OPEN'",
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS uq_cash_register_one_open_per_tenant');
}