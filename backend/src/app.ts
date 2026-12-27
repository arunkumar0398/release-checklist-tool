import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { createYoga } from 'graphql-yoga';
import { ReleaseRepository, getPerfMode } from './db.js';
import { TtlCache } from './cache.js';
import { buildSchema, GraphQLContext } from './schema.js';

export function createApp(repo: ReleaseRepository, cache = new TtlCache()) {
  const app = express();
  const perfMode = getPerfMode();

  const allowedOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
    : true;

  app.use(
    cors({
      origin: allowedOrigins,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  if (perfMode === 'optimized') {
    app.use(compression());
  }

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', perfMode });
  });

  const yoga = createYoga<GraphQLContext>({
    schema: buildSchema(),
    graphqlEndpoint: '/graphql',
    context: () => ({ repo, cache }),
  });

  app.use(yoga.graphqlEndpoint, (req, res) => {
    void yoga(req, res);
  });

  return app;
}
