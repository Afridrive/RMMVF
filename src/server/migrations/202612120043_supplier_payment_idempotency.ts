import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('supplier_payments'))) return;

  const hasIdempotencyKey = await knex.schema.hasColumn(
    'supplier_payments',
    'idempotency_key',
  );
  const hasRequestHash = await knex.schema.hasColumn('supplier_payments', 'request_hash');

  if (!hasIdempotencyKey || !hasRequestHash) {
    await knex.schema.alterTable('supplier_payments', (table) => {
      if (!hasIdempotencyKey) table.string('idempotency_key', 120).nullable();
      if (!hasRequestHash) table.string('request_hash', 64).nullable();
    });
  }

  await knex.raw(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_payments_idempotency ON supplier_payments (restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL',
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS uq_supplier_payments_idempotency');
  if (await knex.schema.hasTable('supplier_payments')) {
    if (await knex.schema.hasColumn('supplier_payments', 'request_hash')) {
      await knex.schema.alterTable('supplier_payments', (table) => table.dropColumn('request_hash'));
    }
    if (await knex.schema.hasColumn('supplier_payments', 'idempotency_key')) {
      await knex.schema.alterTable('supplier_payments', (table) => table.dropColumn('idempotency_key'));
    }
  }
}
