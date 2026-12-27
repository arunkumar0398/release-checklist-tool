import 'dotenv/config';
import { createPool, initDatabase, PostgresReleaseRepository, getPerfMode } from './db.js';
import { createApp } from './app.js';

const PORT = parseInt(process.env.PORT || '4000', 10);

async function main() {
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
