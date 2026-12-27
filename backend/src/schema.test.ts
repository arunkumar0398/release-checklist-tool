import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { ReleaseRepository, ReleaseRow, UpdateReleasePayload } from './db.js';
import { RELEASE_STEPS, computeReleaseStatus } from './steps.js';
import { TtlCache } from './cache.js';

class InMemoryReleaseRepository implements ReleaseRepository {
  private rows = new Map<string, ReleaseRow>();

  async listReleases(): Promise<ReleaseRow[]> {
    return Array.from(this.rows.values()).sort(
      (a, b) => b.release_date.getTime() - a.release_date.getTime(),
    );
  }

  async getReleaseById(id: string): Promise<ReleaseRow | null> {
    return this.rows.get(id) ?? null;
  }

  async createRelease(input: {
    name: string;
    releaseDate: Date;
    additionalInfo?: string | null;
    completedSteps?: string[];
  }): Promise<ReleaseRow> {
    const now = new Date();
    const row: ReleaseRow = {
      id: randomUUID(),
      name: input.name,
      release_date: input.releaseDate,
      additional_info: input.additionalInfo ?? null,
      completed_steps: input.completedSteps ?? [],
      created_at: now,
      updated_at: now,
    };
    this.rows.set(row.id, row);
    return row;
  }

  async updateRelease(id: string, input: UpdateReleasePayload): Promise<ReleaseRow | null> {
    const existing = this.rows.get(id);
    if (!existing) return null;
    const updated: ReleaseRow = {
      ...existing,
      name: input.name !== undefined ? input.name : existing.name,
      release_date: input.releaseDate !== undefined ? input.releaseDate : existing.release_date,
      additional_info:
        Object.prototype.hasOwnProperty.call(input, 'additionalInfo') &&
        input.additionalInfo !== undefined
          ? input.additionalInfo
          : existing.additional_info,
      completed_steps:
        input.completedSteps !== undefined ? input.completedSteps : existing.completed_steps,
      updated_at: new Date(),
    };
    this.rows.set(id, updated);
    return updated;
  }

  async toggleReleaseStep(
    id: string,
    stepId: string,
    completed: boolean,
  ): Promise<ReleaseRow | null> {
    const existing = this.rows.get(id);
    if (!existing) return null;
    const set = new Set(existing.completed_steps);
    if (completed) {
      set.add(stepId);
    } else {
      set.delete(stepId);
    }
    const updated: ReleaseRow = {
      ...existing,
      completed_steps: Array.from(set),
      updated_at: new Date(),
    };
    this.rows.set(id, updated);
    return updated;
  }

  async deleteRelease(id: string): Promise<boolean> {
    return this.rows.delete(id);
  }
}

describe('computeReleaseStatus', () => {
  it('returns planned when no steps are completed', () => {
    expect(computeReleaseStatus([])).toBe('planned');
  });

  it('returns ongoing when some but not all steps are completed', () => {
    expect(computeReleaseStatus(['code_freeze'])).toBe('ongoing');
    expect(computeReleaseStatus(RELEASE_STEPS.slice(0, 7).map((s) => s.id))).toBe('ongoing');
  });

  it('returns done when all 8 steps are completed', () => {
    expect(computeReleaseStatus(RELEASE_STEPS.map((s) => s.id))).toBe('done');
  });
});

describe('GraphQL API, write protection, and rate limiting', () => {
  let repo: InMemoryReleaseRepository;
  let app: ReturnType<typeof createApp>;
  const origWriteKey = process.env.API_WRITE_KEY;

  beforeEach(() => {
    delete process.env.API_WRITE_KEY;
    repo = new InMemoryReleaseRepository();
    app = createApp(repo, new TtlCache());
  });

  afterEach(() => {
    if (origWriteKey === undefined) {
      delete process.env.API_WRITE_KEY;
    } else {
      process.env.API_WRITE_KEY = origWriteKey;
    }
  });

  it('returns 8 fixed steps', async () => {
    const res = await request(app)
      .post('/graphql')
      .send({ query: '{ steps { id order label } }' });

    expect(res.status).toBe(200);
    expect(res.body.data.steps).toHaveLength(8);
  });

  it('creates, updates, toggles steps, and deletes a release', async () => {
    const createRes = await request(app)
      .post('/graphql')
      .send({
        query: `
          mutation {
            createRelease(input: {
              name: "v1.2.0",
              date: "2026-12-27T12:00:00.000Z",
              additionalInfo: "Initial notes"
            }) {
              id
              name
              status
              additionalInfo
              completedSteps
            }
          }
        `,
      });

    expect(createRes.status).toBe(200);
    const created = createRes.body.data.createRelease;
    expect(created.status).toBe('planned');

    const toggleRes = await request(app)
      .post('/graphql')
      .send({
        query: `
          mutation($id: ID!) {
            toggleReleaseStep(id: $id, stepId: "code_freeze", completed: true) {
              id
              status
              completedSteps
            }
          }
        `,
        variables: { id: created.id },
      });

    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.data.toggleReleaseStep.status).toBe('ongoing');
    expect(toggleRes.body.data.toggleReleaseStep.completedSteps).toEqual(['code_freeze']);

    const allStepIds = RELEASE_STEPS.map((s) => s.id);
    const updateRes = await request(app)
      .post('/graphql')
      .send({
        query: `
          mutation($id: ID!, $steps: [ID!]) {
            updateRelease(id: $id, input: {
              additionalInfo: "All green!",
              completedSteps: $steps
            }) {
              id
              status
              additionalInfo
              completedSteps
            }
          }
        `,
        variables: { id: created.id, steps: allStepIds },
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.updateRelease.status).toBe('done');

    const deleteRes = await request(app)
      .post('/graphql')
      .send({
        query: `mutation($id: ID!) { deleteRelease(id: $id) }`,
        variables: { id: created.id },
      });

    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.deleteRelease).toBe(true);
  });

  it('rejects unauthorized mutations with 401 when API_WRITE_KEY is set and allows valid x-api-key', async () => {
    process.env.API_WRITE_KEY = 'super-secret-passphrase';

    const unauthRes = await request(app)
      .post('/graphql')
      .send({
        query: `
          mutation {
            createRelease(input: { name: "Blocked", date: "2026-12-27T12:00:00.000Z" }) {
              id
            }
          }
        `,
      });

    expect(unauthRes.status).toBe(401);
    expect(unauthRes.body.errors[0].extensions.code).toBe('UNAUTHORIZED');

    const authRes = await request(app)
      .post('/graphql')
      .set('x-api-key', 'super-secret-passphrase')
      .send({
        query: `
          mutation {
            createRelease(input: { name: "Allowed", date: "2026-12-27T12:00:00.000Z" }) {
              id
              name
            }
          }
        `,
      });

    expect(authRes.status).toBe(200);
    expect(authRes.body.data.createRelease.name).toBe('Allowed');
  });

  it('enforces rate limiting on /graphql', async () => {
    const limitedApp = createApp(repo, new TtlCache(), { rateLimitMax: 2 });

    const r1 = await request(limitedApp).post('/graphql').send({ query: '{ steps { id } }' });
    const r2 = await request(limitedApp).post('/graphql').send({ query: '{ steps { id } }' });
    const r3 = await request(limitedApp).post('/graphql').send({ query: '{ steps { id } }' });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
  });
});
