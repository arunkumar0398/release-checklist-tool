import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ResponseTracker, isValidReleasesGraphQLBody, summarizeStage } from './accounting.mjs';

describe('stress-test accounting', () => {
  it('accepts valid HTTP 200 GraphQL releases response', () => {
    const tracker = new ResponseTracker();
    tracker.recordResponse(200, JSON.stringify({ data: { releases: [] } }));
    assert.equal(tracker.ok2xx, 1);
    assert.equal(tracker.graphql2xxErrors, 0);
    assert.equal(tracker.httpNon2xx, 0);
  });

  it('counts HTTP 200 with GraphQL errors as graphql2xxErrors only', () => {
    const tracker = new ResponseTracker();
    tracker.recordResponse(
      200,
      JSON.stringify({ data: null, errors: [{ message: 'DB pool exhausted' }] }),
    );
    assert.equal(tracker.ok2xx, 0);
    assert.equal(tracker.graphql2xxErrors, 1);
    assert.equal(tracker.httpNon2xx, 0);
  });

  it('counts HTTP 500 with invalid JSON as httpNon2xx only (no double counting)', () => {
    const tracker = new ResponseTracker();
    tracker.recordResponse(500, '<html>Internal Server Error</html>');
    assert.equal(tracker.ok2xx, 0);
    assert.equal(tracker.graphql2xxErrors, 0);
    assert.equal(tracker.httpNon2xx, 1);
  });

  it('does not add errors + timeouts together in summarizeStage', () => {
    const tracker = new ResponseTracker();
    tracker.recordResponse(200, JSON.stringify({ data: { releases: [{ id: '1' }] } }));
    tracker.recordResponse(200, JSON.stringify({ errors: [{ message: 'boom' }] }));
    tracker.recordResponse(500, 'not-json');

    const summary = summarizeStage({
      connections: 10,
      durationSec: 10,
      tracker,
      autocannonResult: {
        requests: { average: 100 },
        latency: { p50: 5, p90: 12, p97_5: 18, p99: 25 },
        errors: 2, // autocannon includes the 2 timeouts inside errors
        timeouts: 2,
      },
    });

    assert.equal(summary.ok, 1);
    assert.equal(summary.graphqlErrors, 1);
    assert.equal(summary.httpNon2xx, 1);
    assert.equal(summary.transportErrors, 2);
    assert.equal(summary.timeouts, 2);
    // 1 graphqlError + 1 httpNon2xx + 2 transportErrors = 4 (NOT 6!)
    assert.equal(summary.dropped, 4);
    assert.equal(summary.errorRate, '80.00%');
    assert.equal(summary.p90Ms, 12);
    assert.equal(summary.p97_5Ms, 18);
  });

  it('rejects unexpected data shape without releases array', () => {
    assert.equal(isValidReleasesGraphQLBody(JSON.stringify({ data: { ok: true } })), false);
  });
});
