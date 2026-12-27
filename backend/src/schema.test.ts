import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { ReleaseRepository, ReleaseRow } from './db.js';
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

  async updateRelease(
    id: string,
    input: {
      name?: string;
      releaseDate?: Date;
      additionalInfo?: string | null;
      completedSteps?: string[];
    },
  ): Promise<ReleaseRow | null> {
    const existing = this.rows.get(id);
    if (!existing) return null;
    const updated: ReleaseRow = {
      ...existing,
      name: input.name !== undefined ? input.name : existing.name,
      release_date: input.releaseDate !== undefined ? input.releaseDate : existing.release_date,
      additional_info:
        input.additionalInfo !== undefined ? input.additionalInfo : existing.additional_info,
      completed_steps:
        input.completedSteps !== undefined ? input.completedSteps : existing.completed_steps,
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

describe('GraphQL API', () => {
  let repo: InMemoryReleaseRepository;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    repo = new InMemoryReleaseRepository();
    app = createApp(repo, new TtlCache());
  });

  it('returns 8 fixed steps', async () => {
    const res = await request(app)
      .post('/graphql')
      .send({ query: '{ steps { id order label } }' });

    expect(res.status).toBe(200);
    expect(res.body.data.steps).toHaveLength(8);
  });

  it('creates, updates, toggles steps, and deletes a release', async () => {
    // 1. Create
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
    expect(created.name).toBe('v1.2.0');
    expect(created.status).toBe('planned');
    expect(created.completedSteps).toEqual([]);

    // 2. Toggle one step -> status becomes ongoing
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

    // 3. Update all steps + additionalInfo -> status becomes done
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
    expect(updateRes.body.data.updateRelease.additionalInfo).toBe('All green!');

    // 4. Delete
    const deleteRes = await request(app)
      .post('/graphql')
      .send({
        query: `mutation($id: ID!) { deleteRelease(id: $id) }`,
        variables: { id: created.id },
      });

    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.deleteRelease).toBe(true);

    // 5. List should now be empty
    const listRes = await request(app)
      .post('/graphql')
      .send({ query: '{ releases { id } }' });

    expect(listRes.body.data.releases).toEqual([]);
  });
});
