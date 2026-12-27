import 'dotenv/config';
import { createPool, initDatabase, PostgresReleaseRepository, getPerfMode } from './db.js';
import { createApp } from './app.js';

const PORT = parseInt(process.env.PORT || '4000', 10);

function assertProductionConfig() {
  const requireWriteKey =
    process.env.NODE_ENV === 'production' || process.env.REQUIRE_WRITE_KEY === 'true';

  if (requireWriteKey && !process.env.API_WRITE_KEY?.trim()) {
    throw new Error(
      'Fatal: API_WRITE_KEY must be set when NODE_ENV=production or REQUIRE_WRITE_KEY=true (fail-closed write protection).',
    );
  }
}

async function main() {
  assertProductionConfig();

  const pool = createPool();
  await initDatabase(pool);

  const repo = new PostgresReleaseRepository(pool);
  const app = createApp(repo);

  const server = app.listen(PORT, () => {
    console.log(`ReleaseCheck GraphQL API listening on port ${PORT} (PERF_MODE=${getPerfMode()})`);
  });

  if (getPerfMode() === 'optimized') {
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 66000;
  }

  const shutdown = async () => {
    console.log('Shutting down gracefully...');
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
