import { Pool, PoolConfig } from 'pg';

export type PerfMode = 'baseline' | 'optimized';

export function getPerfMode(): PerfMode {
  return process.env.PERF_MODE === 'baseline' ? 'baseline' : 'optimized';
}

export interface ReleaseRow {
  id: string;
  name: string;
  release_date: Date;
  additional_info: string | null;
  completed_steps: string[];
  created_at: Date;
  updated_at: Date;
}

export interface ReleaseRepository {
  listReleases(): Promise<ReleaseRow[]>;
  getReleaseById(id: string): Promise<ReleaseRow | null>;
  createRelease(input: {
    name: string;
    releaseDate: Date;
    additionalInfo?: string | null;
    completedSteps?: string[];
  }): Promise<ReleaseRow>;
  updateRelease(
    id: string,
    input: {
      name?: string;
      releaseDate?: Date;
      additionalInfo?: string | null;
      completedSteps?: string[];
    },
  ): Promise<ReleaseRow | null>;
  deleteRelease(id: string): Promise<boolean>;
}

export function createPool(connectionString?: string): Pool {
  const url = connectionString || process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/releasecheck';
  const mode = getPerfMode();
  const needsSsl =
    process.env.PGSSL === 'true' ||
    url.includes('sslmode=require') ||
    url.includes('neon.tech') ||
    url.includes('supabase.co');

  const config: PoolConfig = {
    connectionString: url,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    ...(mode === 'baseline'
      ? {
          max: 2,
          connectionTimeoutMillis: 2000,
          idleTimeoutMillis: 5000,
        }
      : {
          max: 25,
          connectionTimeoutMillis: 5000,
          idleTimeoutMillis: 30000,
          keepAlive: true,
        }),
  };

  return new Pool(config);
}

export async function initDatabase(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS releases (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      release_date TIMESTAMPTZ NOT NULL,
      additional_info TEXT,
      completed_steps TEXT[] NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  if (getPerfMode() === 'optimized') {
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_releases_release_date
      ON releases (release_date DESC, created_at DESC);
    `);
  }

  // Seed initial sample releases if table is empty (only when SEED_SAMPLE_DATA !== 'false')
  if (process.env.SEED_SAMPLE_DATA !== 'false') {
    const { rows } = await pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM releases');
    if (parseInt(rows[0]?.count ?? '0', 10) === 0) {
      await pool.query(`
        INSERT INTO releases (name, release_date, additional_info, completed_steps)
        VALUES
          ('Version 1.0.1', '2026-10-20T10:00:00Z', 'Initial production patch release', ARRAY[
            'code_freeze', 'tests_passing', 'build_tagged', 'security_scan',
            'staging_deployed', 'qa_verified', 'prod_deployed', 'release_announced'
          ]),
          ('Version 1.1.0', '2026-11-10T14:00:00Z', 'Feature release with GraphQL checklist', ARRAY[
            'code_freeze', 'tests_passing', 'build_tagged'
          ]),
          ('Version 2.0.0-beta', '2026-12-27T17:00:00Z', 'Upcoming major release', ARRAY[]::TEXT[]);
      `);
    }
  }
}

export class PostgresReleaseRepository implements ReleaseRepository {
  constructor(private readonly pool: Pool) {}

  async listReleases(): Promise<ReleaseRow[]> {
    const { rows } = await this.pool.query<ReleaseRow>(
      `SELECT id, name, release_date, additional_info, completed_steps, created_at, updated_at
       FROM releases
       ORDER BY release_date DESC, created_at DESC`,
    );
    return rows;
  }

  async getReleaseById(id: string): Promise<ReleaseRow | null> {
    const { rows } = await this.pool.query<ReleaseRow>(
      `SELECT id, name, release_date, additional_info, completed_steps, created_at, updated_at
       FROM releases
       WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async createRelease(input: {
    name: string;
    releaseDate: Date;
    additionalInfo?: string | null;
    completedSteps?: string[];
  }): Promise<ReleaseRow> {
    const { rows } = await this.pool.query<ReleaseRow>(
      `INSERT INTO releases (name, release_date, additional_info, completed_steps)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, release_date, additional_info, completed_steps, created_at, updated_at`,
      [input.name, input.releaseDate, input.additionalInfo ?? null, input.completedSteps ?? []],
    );
    return rows[0];
  }

  async updateRelease(
    id: string,
    input: {
      name?: string;
      releaseDate?: Date;
      additionalInfo?: string | null;
      completedSteps?: string[];
    },
  ): Promise<ReleaseRow | null> {
    const existing = await this.getReleaseById(id);
    if (!existing) {
      return null;
    }

    const nextName = input.name !== undefined ? input.name : existing.name;
    const nextDate = input.releaseDate !== undefined ? input.releaseDate : existing.release_date;
    const nextInfo = input.additionalInfo !== undefined ? input.additionalInfo : existing.additional_info;
    const nextSteps = input.completedSteps !== undefined ? input.completedSteps : existing.completed_steps;

    const { rows } = await this.pool.query<ReleaseRow>(
      `UPDATE releases
       SET name = $2,
           release_date = $3,
           additional_info = $4,
           completed_steps = $5,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, name, release_date, additional_info, completed_steps, created_at, updated_at`,
      [id, nextName, nextDate, nextInfo, nextSteps],
    );
    return rows[0] ?? null;
  }

  async deleteRelease(id: string): Promise<boolean> {
    const result = await this.pool.query('DELETE FROM releases WHERE id = $1', [id]);
    return (result.rowCount ?? 0) > 0;
  }
}
