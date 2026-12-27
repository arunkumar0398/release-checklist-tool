import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { rateLimit } from 'express-rate-limit';
import { createYoga } from 'graphql-yoga';
import { ReleaseRepository, getPerfMode } from './db.js';
import { TtlCache } from './cache.js';
import { buildSchema, GraphQLContext } from './schema.js';

export interface AppOptions {
  rateLimitMax?: number;
}

function extractWriteKey(headers: Headers): string | undefined {
  const apiKey = headers.get('x-api-key');
  if (apiKey) return apiKey;
  const auth = headers.get('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return undefined;
}

export function createApp(
  repo: ReleaseRepository,
  cache = new TtlCache(),
  options: AppOptions = {},
) {
  const app = express();
  const perfMode = getPerfMode();

  // Trust Render / Vercel reverse proxy for accurate client IP rate limiting
  app.set('trust proxy', 1);

  const allowedOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
    : true;

  app.use(
    cors({
      origin: allowedOrigins,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key'],
    }),
  );

  if (perfMode === 'optimized') {
    app.use(compression());
  }

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', perfMode });
  });

  const maxRequests =
    options.rateLimitMax ?? parseInt(process.env.RATE_LIMIT_MAX || '120', 10);

  const graphqlLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: maxRequests,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      errors: [{ message: 'Too many requests, please try again later.' }],
    },
  });

  const yoga = createYoga<GraphQLContext>({
    schema: buildSchema(),
    graphqlEndpoint: '/graphql',
    context: ({ request }) => ({
      repo,
      cache,
      writeKeyProvided: extractWriteKey(request.headers),
    }),
  });

  app.use(yoga.graphqlEndpoint, graphqlLimiter, (req, res) => {
    void yoga(req, res);
  });

  return app;
}
