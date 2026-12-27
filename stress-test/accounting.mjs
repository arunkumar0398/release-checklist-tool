export function isValidReleasesGraphQLBody(rawBody) {
  if (!rawBody || typeof rawBody !== 'string') {
    return false;
  }
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== 'object') {
      return false;
    }
    if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
      return false;
    }
    if (!parsed.data || !Array.isArray(parsed.data.releases)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export class ResponseTracker {
  constructor() {
    this.ok2xx = 0;
    this.graphql2xxErrors = 0;
    this.httpNon2xx = 0;
  }

  recordResponse(statusCode, rawBody) {
    if (statusCode >= 200 && statusCode < 300) {
      if (isValidReleasesGraphQLBody(rawBody)) {
        this.ok2xx += 1;
      } else {
        this.graphql2xxErrors += 1;
      }
    } else {
      this.httpNon2xx += 1;
    }
  }
}

export function summarizeStage({ connections, durationSec, autocannonResult, tracker }) {
  const ok = tracker.ok2xx;
  const graphqlErrors = tracker.graphql2xxErrors;
  const httpNon2xx = tracker.httpNon2xx;
  // autocannon already includes timeouts inside res.errors
  const transportErrors = autocannonResult.errors || 0;
  const timeouts = autocannonResult.timeouts || 0;

  const dropped = httpNon2xx + transportErrors + graphqlErrors;
  const total = ok + dropped;
  const errorRate = total > 0 ? ((dropped / total) * 100).toFixed(2) : '0.00';

  return {
    users: connections,
    totalReqPerSec: Math.round(autocannonResult.requests?.average || 0),
    okReqPerSec: durationSec > 0 ? Math.round(ok / durationSec) : 0,
    p50Ms: autocannonResult.latency?.p50 ?? 0,
    p90Ms: autocannonResult.latency?.p90 ?? 0,
    p97_5Ms: autocannonResult.latency?.p97_5 ?? 0,
    p99Ms: autocannonResult.latency?.p99 ?? 0,
    ok,
    httpNon2xx,
    transportErrors,
    timeouts,
    graphqlErrors,
    dropped,
    errorRate: `${errorRate}%`,
  };
}
