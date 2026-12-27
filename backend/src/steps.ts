export interface StepDefinition {
  id: string;
  order: number;
  label: string;
}

export const RELEASE_STEPS: readonly StepDefinition[] = [
  { id: 'code_freeze', order: 1, label: 'Code freeze & branch cut' },
  { id: 'tests_passing', order: 2, label: 'Unit & integration tests passing' },
  { id: 'build_tagged', order: 3, label: 'Build artifact & release tag created' },
  { id: 'security_scan', order: 4, label: 'Security & dependency audit passed' },
  { id: 'staging_deployed', order: 5, label: 'Deployed to staging / demo environment' },
  { id: 'qa_verified', order: 6, label: 'QA sign-off & smoke tests in staging' },
  { id: 'prod_deployed', order: 7, label: 'Deployed to production' },
  { id: 'release_announced', order: 8, label: 'Post-release smoke test & release notes published' },
] as const;

export const VALID_STEP_IDS = new Set(RELEASE_STEPS.map((s) => s.id));

export type ReleaseStatus = 'planned' | 'ongoing' | 'done';

export function computeReleaseStatus(completedSteps: string[]): ReleaseStatus {
  const validCompleted = new Set(completedSteps.filter((id) => VALID_STEP_IDS.has(id)));
  if (validCompleted.size === 0) {
    return 'planned';
  }
  if (validCompleted.size >= RELEASE_STEPS.length) {
    return 'done';
  }
  return 'ongoing';
}

export function sanitizeCompletedSteps(steps: string[]): string[] {
  const unique = new Set<string>();
  for (const id of steps) {
    if (VALID_STEP_IDS.has(id)) {
      unique.add(id);
    }
  }
  return Array.from(unique);
}
