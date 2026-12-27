import { createSchema, createGraphQLError } from 'graphql-yoga';
import { timingSafeEqual } from 'node:crypto';
import { ReleaseRepository, ReleaseRow, UpdateReleasePayload, getPerfMode } from './db.js';
import { TtlCache } from './cache.js';
import { RELEASE_STEPS, computeReleaseStatus, sanitizeCompletedSteps } from './steps.js';

export interface GraphQLContext {
  repo: ReleaseRepository;
  cache: TtlCache;
  writeKeyProvided?: string;
}

const typeDefs = /* GraphQL */ `
  enum ReleaseStatus {
    planned
    ongoing
    done
  }

  type StepDefinition {
    id: ID!
    order: Int!
    label: String!
  }

  type Release {
    id: ID!
    name: String!
    date: String!
    status: ReleaseStatus!
    additionalInfo: String
    completedSteps: [ID!]!
    createdAt: String!
    updatedAt: String!
  }

  input CreateReleaseInput {
    name: String!
    date: String!
    additionalInfo: String
    completedSteps: [ID!]
  }

  input UpdateReleaseInput {
    name: String
    date: String
    additionalInfo: String
    completedSteps: [ID!]
  }

  type Query {
    steps: [StepDefinition!]!
    releases: [Release!]!
    release(id: ID!): Release
  }

  type Mutation {
    createRelease(input: CreateReleaseInput!): Release!
    updateRelease(id: ID!, input: UpdateReleaseInput!): Release!
    toggleReleaseStep(id: ID!, stepId: ID!, completed: Boolean!): Release!
    deleteRelease(id: ID!): Boolean!
  }
`;

function mapRelease(row: ReleaseRow) {
  const completedSteps = sanitizeCompletedSteps(row.completed_steps ?? []);
  return {
    id: row.id,
    name: row.name,
    date:
      row.release_date instanceof Date
        ? row.release_date.toISOString()
        : new Date(row.release_date).toISOString(),
    status: computeReleaseStatus(completedSteps),
    additionalInfo: row.additional_info ?? '',
    completedSteps,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : new Date(row.updated_at).toISOString(),
  };
}

function parseDateOrThrow(raw: string): Date {
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw createGraphQLError('Invalid release date format; expected ISO 8601 datetime string.', {
      extensions: { code: 'BAD_USER_INPUT' },
    });
  }
  return parsed;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertValidUuid(id: string): void {
  if (!UUID_REGEX.test(id)) {
    throw createGraphQLError('Invalid release ID format.', {
      extensions: { code: 'BAD_USER_INPUT' },
    });
  }
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function assertWriteAuthorized(ctx: GraphQLContext): void {
  const expectedKey = process.env.API_WRITE_KEY?.trim();
  const requireWriteKey =
    process.env.NODE_ENV === 'production' || process.env.REQUIRE_WRITE_KEY === 'true';

  if (!expectedKey) {
    if (requireWriteKey) {
      throw createGraphQLError('Write protection is misconfigured on the server.', {
        extensions: { code: 'INTERNAL_SERVER_ERROR', http: { status: 500 } },
      });
    }
    return;
  }

  const provided = ctx.writeKeyProvided?.trim();
  if (!provided || !safeEqual(provided, expectedKey)) {
    throw createGraphQLError('Unauthorized: valid write passphrase required.', {
      extensions: { code: 'UNAUTHORIZED', http: { status: 401 } },
    });
  }
}

export function buildSchema() {
  return createSchema<GraphQLContext>({
    typeDefs,
    resolvers: {
      Query: {
        steps: () => RELEASE_STEPS,
        releases: async (_parent, _args, ctx) => {
          const optimized = getPerfMode() === 'optimized';
          const version = ctx.cache.getVersion();
          if (optimized) {
            const cached = ctx.cache.get<ReturnType<typeof mapRelease>[]>('releases:all');
            if (cached) return cached;
          }

          const rows = await ctx.repo.listReleases();
          const mapped = rows.map(mapRelease);

          if (optimized) {
            ctx.cache.setIfVersion('releases:all', mapped, version);
          }
          return mapped;
        },
        release: async (_parent, { id }, ctx) => {
          assertValidUuid(id);
          const optimized = getPerfMode() === 'optimized';
          const version = ctx.cache.getVersion();
          if (optimized) {
            const cached = ctx.cache.get<ReturnType<typeof mapRelease>>(`release:${id}`);
            if (cached) return cached;
          }

          const row = await ctx.repo.getReleaseById(id);
          if (!row) return null;
          const mapped = mapRelease(row);

          if (optimized) {
            ctx.cache.setIfVersion(`release:${id}`, mapped, version);
          }
          return mapped;
        },
      },
      Mutation: {
        createRelease: async (_parent, { input }, ctx) => {
          assertWriteAuthorized(ctx);
          const name = input.name.trim();
          if (!name) {
            throw createGraphQLError('Release name is required.', {
              extensions: { code: 'BAD_USER_INPUT' },
            });
          }
          const releaseDate = parseDateOrThrow(input.date);
          const completedSteps = sanitizeCompletedSteps(input.completedSteps ?? []);

          const row = await ctx.repo.createRelease({
            name,
            releaseDate,
            additionalInfo: input.additionalInfo ?? null,
            completedSteps,
          });

          ctx.cache.invalidate('releases:all');
          return mapRelease(row);
        },
        updateRelease: async (_parent, { id, input }, ctx) => {
          assertWriteAuthorized(ctx);
          assertValidUuid(id);
          const updatePayload: UpdateReleasePayload = {};

          if (input.name !== undefined && input.name !== null) {
            const trimmed = input.name.trim();
            if (!trimmed) {
              throw createGraphQLError('Release name cannot be empty.', {
                extensions: { code: 'BAD_USER_INPUT' },
              });
            }
            updatePayload.name = trimmed;
          }

          if (input.date !== undefined && input.date !== null) {
            updatePayload.releaseDate = parseDateOrThrow(input.date);
          }

          if (Object.prototype.hasOwnProperty.call(input, 'additionalInfo')) {
            updatePayload.additionalInfo = input.additionalInfo;
          }

          if (input.completedSteps !== undefined && input.completedSteps !== null) {
            updatePayload.completedSteps = sanitizeCompletedSteps(input.completedSteps);
          }

          const row = await ctx.repo.updateRelease(id, updatePayload);
          if (!row) {
            throw createGraphQLError('Release not found.', {
              extensions: { code: 'NOT_FOUND' },
            });
          }

          ctx.cache.invalidate('releases:all');
          ctx.cache.invalidate(`release:${id}`);
          return mapRelease(row);
        },
        toggleReleaseStep: async (_parent, { id, stepId, completed }, ctx) => {
          assertWriteAuthorized(ctx);
          assertValidUuid(id);
          const validIds = new Set(RELEASE_STEPS.map((s) => s.id));
          if (!validIds.has(stepId)) {
            throw createGraphQLError(`Unknown step ID: ${stepId}`, {
              extensions: { code: 'BAD_USER_INPUT' },
            });
          }

          const row = await ctx.repo.toggleReleaseStep(id, stepId, completed);
          if (!row) {
            throw createGraphQLError('Release not found.', {
              extensions: { code: 'NOT_FOUND' },
            });
          }

          ctx.cache.invalidate('releases:all');
          ctx.cache.invalidate(`release:${id}`);
          return mapRelease(row);
        },
        deleteRelease: async (_parent, { id }, ctx) => {
          assertWriteAuthorized(ctx);
          assertValidUuid(id);
          const deleted = await ctx.repo.deleteRelease(id);
          ctx.cache.invalidate('releases:all');
          ctx.cache.invalidate(`release:${id}`);
          return deleted;
        },
      },
    },
  });
}
