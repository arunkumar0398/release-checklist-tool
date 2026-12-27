import autocannon from 'autocannon';
import { ResponseTracker, summarizeStage } from './accounting.mjs';

const TARGET_URL = process.env.TARGET_URL || 'http://localhost:4000/graphql';
const DURATION_SEC = parseInt(process.env.DURATION_SEC || '10', 10);
const LEVELS = (process.env.CONCURRENCY_LEVELS || '10,25,50,100,200,400')
  .split(',')
  .map((n) => parseInt(n.trim(), 10))
  .filter((n) => Number.isFinite(n) && n > 0);

const DEFAULT_QUERY = `
  query StressReleases {
    releases {
      id
      name
      date
      status
      additionalInfo
      completedSteps
    }
  }
`;

const QUERY_PAYLOAD = JSON.stringify({
  query: process.env.GRAPHQL_QUERY || DEFAULT_QUERY,
});

function runLevel(connections) {
  const tracker = new ResponseTracker();

  return new Promise((resolve, reject) => {
    const instance = autocannon(
      {
        url: TARGET_URL,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: QUERY_PAYLOAD,
        connections,
        duration: DURATION_SEC,
        timeout: 10,
        setupClient: (client) => {
          let latestBody = '';
          client.on('body', (body) => {
            latestBody = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
          });
          client.on('response', (statusCode) => {
            tracker.recordResponse(statusCode, latestBody);
            latestBody = '';
          });
        },
      },
      (err, result) => {
        if (err) return reject(err);
        resolve({ result, tracker });
      },
    );
    autocannon.track(instance, { renderProgressBar: false });
  });
}

async function main() {
  console.log(`\nTarget: ${TARGET_URL}`);
  console.log(`Duration per stage: ${DURATION_SEC}s`);
  console.log(`Concurrency levels: ${LEVELS.join(', ')}\n`);

  const summary = [];

  for (const connections of LEVELS) {
    process.stdout.write(`Running ${connections} concurrent users... `);
    const { result, tracker } = await runLevel(connections);
    const row = summarizeStage({
      connections,
      durationSec: DURATION_SEC,
      autocannonResult: result,
      tracker,
    });
    summary.push(row);
    console.log(
      `done (total=${row.totalReqPerSec} req/s, ok=${row.okReqPerSec} req/s, p90=${row.p90Ms}ms, p99=${row.p99Ms}ms, dropped=${row.dropped})`,
    );
  }

  console.log('\n=== Stress Test Summary ===');
  console.table(summary);
}

main().catch((err) => {
  console.error('Stress test failed:', err);
  process.exit(1);
});
