import autocannon from 'autocannon';

const TARGET_URL = process.env.TARGET_URL || 'http://localhost:4000/graphql';
const DURATION_SEC = parseInt(process.env.DURATION_SEC || '10', 10);
const LEVELS = (process.env.CONCURRENCY_LEVELS || '10,25,50,100,200,400')
  .split(',')
  .map((n) => parseInt(n.trim(), 10))
  .filter((n) => Number.isFinite(n) && n > 0);

const QUERY_PAYLOAD = JSON.stringify({
  query: `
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
  `,
});

function runLevel(connections) {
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
      },
      (err, result) => {
        if (err) return reject(err);
        resolve(result);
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
    const res = await runLevel(connections);
    const total = res['2xx'] + res.non2xx + res.errors + res.timeouts;
    const dropped = res.non2xx + res.errors + res.timeouts;
    const errorRate = total > 0 ? ((dropped / total) * 100).toFixed(2) : '0.00';

    const row = {
      users: connections,
      reqPerSec: Math.round(res.requests.average),
      p50Ms: res.latency.p50,
      p95Ms: res.latency.p90,
      p99Ms: res.latency.p99,
      ok2xx: res['2xx'],
      dropped,
      errorRate: `${errorRate}%`,
    };
    summary.push(row);
    console.log(
      `done (${row.reqPerSec} req/s, p99=${row.p99Ms}ms, dropped=${row.dropped})`,
    );
  }

  console.log('\n=== Stress Test Summary ===');
  console.table(summary);
}

main().catch((err) => {
  console.error('Stress test failed:', err);
  process.exit(1);
});
