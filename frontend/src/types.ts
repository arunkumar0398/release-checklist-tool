export type ReleaseStatus = 'planned' | 'ongoing' | 'done';

export interface StepDefinition {
  id: string;
  order: number;
  label: string;
}

export interface Release {
  id: string;
  name: string;
  date: string;
  status: ReleaseStatus;
  additionalInfo: string;
  completedSteps: string[];
  createdAt: string;
  updatedAt: string;
}

export function computeStatus(completedSteps: string[], totalSteps: number): ReleaseStatus {
  if (completedSteps.length === 0) return 'planned';
  if (totalSteps > 0 && completedSteps.length >= totalSteps) return 'done';
  return 'ongoing';
}

export function formatStatusLabel(status: ReleaseStatus): string {
  switch (status) {
    case 'planned':
      return 'Planned';
    case 'ongoing':
      return 'Ongoing';
    case 'done':
      return 'Done';
  }
}
