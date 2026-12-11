import { afterEach, describe, expect, it } from '@jest/globals';
import { buildPostgresKnexConfig } from '../db/knexfile.ts';

describe('PostgreSQL pool sizing', () => {
  const previous = {
    vercel: process.env.VERCEL,
    min: process.env.DB_POOL_MIN,
    max: process.env.DB_POOL_MAX,
  };

  afterEach(() => {
    if (previous.vercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous.vercel;
    if (previous.min === undefined) delete process.env.DB_POOL_MIN;
    else process.env.DB_POOL_MIN = previous.min;
    if (previous.max === undefined) delete process.env.DB_POOL_MAX;
    else process.env.DB_POOL_MAX = previous.max;
  });

  it('uses a single connection per Vercel function by default', () => {
    process.env.VERCEL = '1';
    delete process.env.DB_POOL_MIN;
    delete process.env.DB_POOL_MAX;

    const config = buildPostgresKnexConfig('postgres://user:pass@localhost:5432/postgres');
    expect(config.pool).toMatchObject({ min: 0, max: 1 });
  });

  it('keeps an explicit pool size override available to operators', () => {
    process.env.VERCEL = '1';
    process.env.DB_POOL_MIN = '0';
    process.env.DB_POOL_MAX = '2';

    const config = buildPostgresKnexConfig('postgres://user:pass@localhost:5432/postgres');
    expect(config.pool).toMatchObject({ min: 0, max: 2 });
  });
});
