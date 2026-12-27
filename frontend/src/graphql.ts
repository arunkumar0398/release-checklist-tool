import { Release, StepDefinition } from './types';

const GRAPHQL_URL = import.meta.env.VITE_GRAPHQL_URL || 'http://localhost:4000/graphql';

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message: string }>;
}

async function graphqlRequest<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!response.ok) {
    throw new Error(`API request failed with status ${response.status}`);
  }

  const json = (await response.json()) as GraphQLResponse<T>;
  if (json.errors && json.errors.length > 0) {
    throw new Error(json.errors.map((e) => e.message).join(', '));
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

export async function createRelease(input: {
  name: string;
  date: string;
  additionalInfo?: string;
  completedSteps?: string[];
}): Promise<Release> {
  const query = `
    mutation CreateRelease($input: CreateReleaseInput!) {
      createRelease(input: $input) {
        ${RELEASE_FIELDS}
      }
    }
  `;
  const data = await graphqlRequest<{ createRelease: Release }>(query, { input });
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
): Promise<Release> {
  const query = `
    mutation UpdateRelease($id: ID!, $input: UpdateReleaseInput!) {
      updateRelease(id: $id, input: $input) {
        ${RELEASE_FIELDS}
      }
    }
  `;
  const data = await graphqlRequest<{ updateRelease: Release }>(query, { id, input });
  return data.updateRelease;
}

export async function deleteRelease(id: string): Promise<boolean> {
  const query = `
    mutation DeleteRelease($id: ID!) {
      deleteRelease(id: $id)
    }
  `;
  const data = await graphqlRequest<{ deleteRelease: boolean }>(query, { id });
  return data.deleteRelease;
}
