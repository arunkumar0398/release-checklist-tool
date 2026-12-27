import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { PostgresReleaseRepository, createPool, initDatabase } from './db.js';
import { RELEASE_STEPS, computeReleaseStatus } from './steps.js';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;

if (!TEST_DB_URL) {
  console.warn(
    '[db.integration.test.ts] Skipping PostgreSQL integration tests: TEST_DATABASE_URL is not set.',
  );
}

describe.skipIf(!TEST_DB_URL)('PostgresReleaseRepository integration & concurrency', () => {
  let pool: Pool;
  let repo: PostgresReleaseRepository;

  beforeAll(async () => {
    process.env.SEED_SAMPLE_DATA = 'false';
    pool = createPool(TEST_DB_URL);
    await initDatabase(pool);
    repo = new PostgresReleaseRepository(pool);
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE TABLE releases');
  });

  afterAll(async () => {
    await pool.query('TRUNCATE TABLE releases');
    await pool.end();
  });

  it('performs full CRUD and handles empty string / explicit null additionalInfo', async () => {
    const created = await repo.createRelease({
      name: 'v1.0.0-pg',
      releaseDate: new Date('2026-12-27T10:00:00Z'),
      additionalInfo: 'Initial notes',
    });

    expect(created.id).toBeTruthy();
    expect(created.additional_info).toBe('Initial notes');

    const cleared = await repo.updateRelease(created.id, { additionalInfo: '' });
    expect(cleared?.additional_info).toBe('');

    const nulled = await repo.updateRelease(created.id, { additionalInfo: null });
    expect(nulled?.additional_info).toBeNull();

    const list = await repo.listReleases();
    expect(list).toHaveLength(1);

    const deleted = await repo.deleteRelease(created.id);
    expect(deleted).toBe(true);
    expect(await repo.listReleases()).toHaveLength(0);
  });

  it('preserves all 8 steps under concurrent toggleReleaseStep calls', async () => {
    const created = await repo.createRelease({
      name: 'v2.0.0-concurrent',
      releaseDate: new Date('2026-12-27T12:00:00Z'),
    });

    await Promise.all(
      RELEASE_STEPS.map((step) => repo.toggleReleaseStep(created.id, step.id, true)),
    );

    const final = await repo.getReleaseById(created.id);
    expect(final).not.toBeNull();
    expect(final!.completed_steps).toHaveLength(8);
    expect(new Set(final!.completed_steps)).toEqual(new Set(RELEASE_STEPS.map((s) => s.id)));
    expect(computeReleaseStatus(final!.completed_steps)).toBe('done');
  });

  it('preserves untouched fields during concurrent partial updateRelease calls', async () => {
    const created = await repo.createRelease({
      name: 'initial-name',
      releaseDate: new Date('2026-12-27T12:00:00Z'),
      additionalInfo: 'initial-info',
    });

    await Promise.all([
      repo.updateRelease(created.id, { name: 'updated-name' }),
      repo.updateRelease(created.id, { additionalInfo: 'updated-info' }),
    ]);

    const final = await repo.getReleaseById(created.id);
    expect(final?.name).toBe('updated-name');
    expect(final?.additional_info).toBe('updated-info');
  });
});
