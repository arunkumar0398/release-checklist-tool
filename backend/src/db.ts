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

export interface UpdateReleasePayload {
  name?: string;
  releaseDate?: Date;
  additionalInfo?: string | null;
  completedSteps?: string[];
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
  updateRelease(id: string, input: UpdateReleasePayload): Promise<ReleaseRow | null>;
  toggleReleaseStep(id: string, stepId: string, completed: boolean): Promise<ReleaseRow | null>;
  deleteRelease(id: string): Promise<boolean>;
}

export function createPool(connectionString?: string): Pool {
  const url =
    connectionString ||
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres@localhost:5432/releasecheck';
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

  // Never drop indexes on startup; baseline vs optimized benchmarks use isolated databases.
  if (getPerfMode() === 'optimized' || process.env.CREATE_PERF_INDEX === 'true') {
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_releases_release_date
      ON releases (release_date DESC, created_at DESC);
    `);
  }

  if (process.env.SEED_SAMPLE_DATA !== 'false') {
    const { rows } = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM releases',
    );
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

  async updateRelease(id: string, input: UpdateReleasePayload): Promise<ReleaseRow | null> {
    const sets: string[] = [];
    const values: unknown[] = [id];
    let paramIndex = 2;

    if (input.name !== undefined) {
      sets.push(`name = $${paramIndex++}`);
      values.push(input.name);
    }
    if (input.releaseDate !== undefined) {
      sets.push(`release_date = $${paramIndex++}`);
      values.push(input.releaseDate);
    }
    if (Object.prototype.hasOwnProperty.call(input, 'additionalInfo') && input.additionalInfo !== undefined) {
      sets.push(`additional_info = $${paramIndex++}`);
      values.push(input.additionalInfo);
    }
    if (input.completedSteps !== undefined) {
      sets.push(`completed_steps = $${paramIndex++}`);
      values.push(input.completedSteps);
    }

    if (sets.length === 0) {
      return this.getReleaseById(id);
    }

    sets.push('updated_at = NOW()');

    const { rows } = await this.pool.query<ReleaseRow>(
      `UPDATE releases
       SET ${sets.join(', ')}
       WHERE id = $1
       RETURNING id, name, release_date, additional_info, completed_steps, created_at, updated_at`,
      values,
    );
    return rows[0] ?? null;
  }

  async toggleReleaseStep(
    id: string,
    stepId: string,
    completed: boolean,
  ): Promise<ReleaseRow | null> {
    const { rows } = await this.pool.query<ReleaseRow>(
      `UPDATE releases
       SET completed_steps = CASE
             WHEN $3::boolean THEN
               CASE
                 WHEN $2::text = ANY(completed_steps) THEN completed_steps
                 ELSE array_append(completed_steps, $2::text)
               END
             ELSE array_remove(completed_steps, $2::text)
           END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, name, release_date, additional_info, completed_steps, created_at, updated_at`,
      [id, stepId, completed],
    );
    return rows[0] ?? null;
  }

  async deleteRelease(id: string): Promise<boolean> {
    const result = await this.pool.query('DELETE FROM releases WHERE id = $1', [id]);
    return (result.rowCount ?? 0) > 0;
  }
}
