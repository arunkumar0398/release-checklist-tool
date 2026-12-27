import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { App } from './App';
import * as graphql from './graphql';

const MOCK_STEPS = [
  { id: 'code_freeze', order: 1, label: 'Code freeze & branch cut' },
  { id: 'tests_passing', order: 2, label: 'Unit & integration tests passing' },
  { id: 'build_tagged', order: 3, label: 'Build artifact & release tag created' },
  { id: 'security_scan', order: 4, label: 'Security & dependency audit passed' },
  { id: 'staging_deployed', order: 5, label: 'Deployed to staging / demo environment' },
  { id: 'qa_verified', order: 6, label: 'QA sign-off & smoke tests in staging' },
  { id: 'prod_deployed', order: 7, label: 'Deployed to production' },
  { id: 'release_announced', order: 8, label: 'Post-release smoke test & release notes published' },
];

describe('ReleaseCheck App', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders releases list and computes live status when creating a release', async () => {
    vi.spyOn(graphql, 'fetchInitialData').mockResolvedValue({
      steps: MOCK_STEPS,
      releases: [
        {
          id: '11111111-1111-1111-1111-111111111111',
          name: 'Version 1.0.1',
          date: '2026-10-20T10:00:00.000Z',
          status: 'done',
          additionalInfo: 'Initial release',
          completedSteps: MOCK_STEPS.map((s) => s.id),
          createdAt: '2026-10-20T10:00:00.000Z',
          updatedAt: '2026-10-20T10:00:00.000Z',
        },
      ],
    });

    const createSpy = vi.spyOn(graphql, 'createRelease').mockResolvedValue({
      id: '22222222-2222-2222-2222-222222222222',
      name: 'Version 2.0.0',
      date: '2026-12-27T12:00:00.000Z',
      status: 'ongoing',
      additionalInfo: 'Release notes',
      completedSteps: ['code_freeze'],
      createdAt: '2026-12-27T12:00:00.000Z',
      updatedAt: '2026-12-27T12:00:00.000Z',
    });

    render(<App />);

    expect(await screen.findByText('Version 1.0.1')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /New release/i }));

    expect(screen.getByTestId('live-status')).toHaveTextContent('Planned');

    fireEvent.change(screen.getByLabelText('Release'), {
      target: { value: 'Version 2.0.0' },
    });

    fireEvent.click(screen.getByLabelText('Code freeze & branch cut'));
    expect(screen.getByTestId('live-status')).toHaveTextContent('Ongoing');

    fireEvent.change(screen.getByLabelText('Additional remarks / tasks'), {
      target: { value: 'Release notes' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Save/i }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1);
    });

    expect(await screen.findByText('Version 2.0.0')).toBeInTheDocument();
  });

  it('prompts for passphrase on 401, limits to one retry per entry, and supports cancel', async () => {
    vi.spyOn(graphql, 'fetchInitialData').mockResolvedValue({
      steps: MOCK_STEPS,
      releases: [
        {
          id: '11111111-1111-1111-1111-111111111111',
          name: 'Version 1.0.1',
          date: '2026-10-20T10:00:00.000Z',
          status: 'done',
          additionalInfo: '',
          completedSteps: MOCK_STEPS.map((s) => s.id),
          createdAt: '2026-10-20T10:00:00.000Z',
          updatedAt: '2026-10-20T10:00:00.000Z',
        },
      ],
    });

    const deleteSpy = vi
      .spyOn(graphql, 'deleteRelease')
      .mockRejectedValueOnce(new graphql.UnauthorizedError())
      .mockRejectedValueOnce(new graphql.UnauthorizedError());

    render(<App />);
    expect(await screen.findByText('Version 1.0.1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Version 1.0.1' }));

    expect(await screen.findByRole('dialog', { name: 'Write passphrase' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Passphrase'), {
      target: { value: 'wrong-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Unlock & Retry/i }));

    expect(await screen.findByText('Invalid passphrase. Please try again.')).toBeInTheDocument();
    expect(deleteSpy).toHaveBeenCalledTimes(2); // initial + single retry

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Write passphrase' })).not.toBeInTheDocument();
  });
});
