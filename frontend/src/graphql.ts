import { Release, StepDefinition } from './types';

const GRAPHQL_URL = import.meta.env.VITE_GRAPHQL_URL || 'http://localhost:4000/graphql';

export class UnauthorizedError extends Error {
  constructor(message = 'Unauthorized: valid write passphrase required.') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
}

async function graphqlRequest<T>(
  query: string,
  variables?: Record<string, unknown>,
  writeKey?: string,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (writeKey) {
    headers['x-api-key'] = writeKey;
  }

  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  });

  if (response.status === 401) {
    throw new UnauthorizedError();
  }

  let json: GraphQLResponse<T>;
  try {
    json = (await response.json()) as GraphQLResponse<T>;
  } catch {
    throw new Error(`API request failed with status ${response.status}`);
  }

  if (json.errors && json.errors.length > 0) {
    const isUnauth = json.errors.some(
      (e) =>
        e.extensions?.code === 'UNAUTHORIZED' ||
        e.message.toLowerCase().includes('unauthorized'),
    );
    if (isUnauth) {
      throw new UnauthorizedError(json.errors.map((e) => e.message).join(', '));
    }
    throw new Error(json.errors.map((e) => e.message).join(', '));
  }

  if (!response.ok) {
    throw new Error(`API request failed with status ${response.status}`);
  }

  if (!json.data) {
    throw new Error('No data returned from GraphQL server');
  }

  return json.data;
}

const RELEASE_FIELDS = `
  id
  name
  date
  status
  additionalInfo
  completedSteps
  createdAt
  updatedAt
`;

export async function fetchInitialData(): Promise<{
  steps: StepDefinition[];
  releases: Release[];
}> {
  const query = `
    query InitialData {
      steps {
        id
        order
        label
      }
      releases {
        ${RELEASE_FIELDS}
      }
    }
  `;
  return graphqlRequest<{ steps: StepDefinition[]; releases: Release[] }>(query);
}

export async function createRelease(
  input: {
    name: string;
    date: string;
    additionalInfo?: string;
    completedSteps?: string[];
  },
  writeKey?: string,
): Promise<Release> {
  const query = `
    mutation CreateRelease($input: CreateReleaseInput!) {
      createRelease(input: $input) {
        ${RELEASE_FIELDS}
      }
    }
  `;
  const data = await graphqlRequest<{ createRelease: Release }>(query, { input }, writeKey);
  return data.createRelease;
}

export async function updateRelease(
  id: string,
  input: {
    name?: string;
    date?: string;
    additionalInfo?: string;
    completedSteps?: string[];
  },
  writeKey?: string,
): Promise<Release> {
  const query = `
    mutation UpdateRelease($id: ID!, $input: UpdateReleaseInput!) {
      updateRelease(id: $id, input: $input) {
        ${RELEASE_FIELDS}
      }
    }
  `;
  const data = await graphqlRequest<{ updateRelease: Release }>(query, { id, input }, writeKey);
  return data.updateRelease;
}

export async function deleteRelease(id: string, writeKey?: string): Promise<boolean> {
  const query = `
    mutation DeleteRelease($id: ID!) {
      deleteRelease(id: $id)
    }
  `;
  const data = await graphqlRequest<{ deleteRelease: boolean }>(query, { id }, writeKey);
  return data.deleteRelease;
}
