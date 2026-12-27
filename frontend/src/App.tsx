import { FormEvent, useEffect, useState } from 'react';
import {
  UnauthorizedError,
  createRelease,
  deleteRelease,
  fetchInitialData,
  updateRelease,
} from './graphql';
import { Release, StepDefinition, computeStatus, formatStatusLabel } from './types';

type ViewMode =
  | { type: 'list' }
  | { type: 'create' }
  | { type: 'detail'; releaseId: string };

type PendingMutation =
  | { kind: 'save'; view: ViewMode; name: string; dateInput: string; additionalInfo: string; completedSteps: string[] }
  | { kind: 'delete'; id: string };

function formatDisplayDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function toDatetimeLocalValue(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function App() {
  const [steps, setSteps] = useState<StepDefinition[]>([]);
  const [releases, setReleases] = useState<Release[]>([]);
  const [view, setView] = useState<ViewMode>({ type: 'list' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // In-memory write passphrase (cleared on page refresh)
  const [writeKey, setWriteKey] = useState<string>('');
  const [passphraseModalOpen, setPassphraseModalOpen] = useState(false);
  const [passphraseInput, setPassphraseInput] = useState('');
  const [passphraseError, setPassphraseError] = useState<string | null>(null);
  const [pendingMutation, setPendingMutation] = useState<PendingMutation | null>(null);

  // Form state for create / detail views
  const [name, setName] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [additionalInfo, setAdditionalInfo] = useState('');
  const [completedSteps, setCompletedSteps] = useState<string[]>([]);

  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchInitialData();
      setSteps(data.steps);
      setReleases(data.releases);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load releases');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  function openCreateView() {
    setError(null);
    setName('');
    setDateInput(toDatetimeLocalValue());
    setAdditionalInfo('');
    setCompletedSteps([]);
    setView({ type: 'create' });
  }

  function openDetailView(release: Release) {
    setError(null);
    setName(release.name);
    setDateInput(toDatetimeLocalValue(release.date));
    setAdditionalInfo(release.additionalInfo ?? '');
    setCompletedSteps([...release.completedSteps]);
    setView({ type: 'detail', releaseId: release.id });
  }

  function toggleStep(stepId: string) {
    setCompletedSteps((prev) =>
      prev.includes(stepId) ? prev.filter((id) => id !== stepId) : [...prev, stepId],
    );
  }

  async function executeSave(
    mutation: Extract<PendingMutation, { kind: 'save' }>,
    keyToUse: string,
    allowPromptOnUnauth: boolean,
  ) {
    setSaving(true);
    setError(null);
    try {
      const isoDate = new Date(mutation.dateInput).toISOString();
      if (mutation.view.type === 'create') {
        const created = await createRelease(
          {
            name: mutation.name.trim(),
            date: isoDate,
            additionalInfo: mutation.additionalInfo,
            completedSteps: mutation.completedSteps,
          },
          keyToUse || undefined,
        );
        setReleases((prev) => [created, ...prev]);
        setView({ type: 'list' });
      } else if (mutation.view.type === 'detail') {
        const updated = await updateRelease(
          mutation.view.releaseId,
          {
            name: mutation.name.trim(),
            date: isoDate,
            additionalInfo: mutation.additionalInfo,
            completedSteps: mutation.completedSteps,
          },
          keyToUse || undefined,
        );
        setReleases((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        setView({ type: 'list' });
      }
      setPassphraseModalOpen(false);
      setPendingMutation(null);
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setWriteKey('');
        setPendingMutation(mutation);
        setPassphraseError(
          allowPromptOnUnauth
            ? 'Write passphrase required to save changes.'
            : 'Invalid passphrase. Please try again.',
        );
        setPassphraseModalOpen(true);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to save release');
      }
    } finally {
      setSaving(false);
    }
  }

  async function executeDelete(
    mutation: Extract<PendingMutation, { kind: 'delete' }>,
    keyToUse: string,
    allowPromptOnUnauth: boolean,
  ) {
    setError(null);
    try {
      await deleteRelease(mutation.id, keyToUse || undefined);
      setReleases((prev) => prev.filter((r) => r.id !== mutation.id));
      if (view.type === 'detail' && view.releaseId === mutation.id) {
        setView({ type: 'list' });
      }
      setPassphraseModalOpen(false);
      setPendingMutation(null);
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setWriteKey('');
        setPendingMutation(mutation);
        setPassphraseError(
          allowPromptOnUnauth
            ? 'Write passphrase required to delete releases.'
            : 'Invalid passphrase. Please try again.',
        );
        setPassphraseModalOpen(true);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to delete release');
      }
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Release name is required.');
      return;
    }
    if (!dateInput) {
      setError('Release date is required.');
      return;
    }

    await executeSave(
      { kind: 'save', view, name, dateInput, additionalInfo, completedSteps },
      writeKey,
      true,
    );
  }

  async function handleDelete(id: string) {
    await executeDelete({ kind: 'delete', id }, writeKey, true);
  }

  async function handlePassphraseSubmit(e: FormEvent) {
    e.preventDefault();
    const entered = passphraseInput.trim();
    if (!entered) {
      setPassphraseError('Please enter a passphrase.');
      return;
    }

    setWriteKey(entered);
    setPassphraseInput('');
    setPassphraseError(null);

    if (!pendingMutation) {
      setPassphraseModalOpen(false);
      return;
    }

    // Single retry per entered passphrase (allowPromptOnUnauth = false)
    if (pendingMutation.kind === 'save') {
      await executeSave(pendingMutation, entered, false);
    } else {
      await executeDelete(pendingMutation, entered, false);
    }
  }

  function handlePassphraseCancel() {
    setPassphraseModalOpen(false);
    setPassphraseInput('');
    setPassphraseError(null);
    setPendingMutation(null);
  }

  const liveStatus = computeStatus(completedSteps, steps.length);

  return (
    <div className="app-container">
      <header className="app-header">
        <h1 className="app-title">ReleaseCheck</h1>
        <p className="app-subtitle">Your all-in-one release checklist tool</p>
      </header>

      {error && (
        <div className="alert-error" role="alert">
          {error}
        </div>
      )}

      {view.type === 'list' ? (
        <section className="card" aria-label="All releases">
          <div className="card-header">
            <span className="breadcrumb-current">All releases</span>
            <button type="button" className="btn btn-primary" onClick={openCreateView}>
              New release <span aria-hidden="true">⊕</span>
            </button>
          </div>

          {loading ? (
            <div className="empty-state">Loading releases...</div>
          ) : releases.length === 0 ? (
            <div className="empty-state">
              No releases yet. Click <strong>New release</strong> to create your first checklist.
            </div>
          ) : (
            <div className="table-wrapper">
              <table className="releases-table">
                <thead>
                  <tr>
                    <th>Release</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th></th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {releases.map((release) => (
                    <tr key={release.id}>
                      <td>{release.name}</td>
                      <td>{formatDisplayDate(release.date)}</td>
                      <td>
                        <span className={`status-badge status-${release.status}`}>
                          {formatStatusLabel(release.status)}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn-icon-link"
                          onClick={() => openDetailView(release)}
                          aria-label={`View ${release.name}`}
                        >
                          View <span aria-hidden="true">👁</span>
                        </button>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn-icon-link danger"
                          onClick={() => void handleDelete(release.id)}
                          aria-label={`Delete ${release.name}`}
                        >
                          Delete <span aria-hidden="true">🗑</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="card" aria-label={view.type === 'create' ? 'New release' : 'Edit release'}>
          <div className="card-header">
            <div className="breadcrumb">
              <button
                type="button"
                className="breadcrumb-link"
                onClick={() => setView({ type: 'list' })}
              >
                All releases
              </button>
              <span aria-hidden="true">&gt;</span>
              <span className="breadcrumb-current">
                {view.type === 'create' ? 'New release' : name || 'Release'}
              </span>
            </div>

            {view.type === 'detail' && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleDelete(view.releaseId)}
              >
                Delete <span aria-hidden="true">🗑</span>
              </button>
            )}
          </div>

          <form className="form-body" onSubmit={(e) => void handleSave(e)}>
            <div className="form-row">
              <div className="field">
                <label htmlFor="release-name">Release</label>
                <input
                  id="release-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Version 1.2.0"
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="release-date">Date</label>
                <input
                  id="release-date"
                  type="datetime-local"
                  value={dateInput}
                  onChange={(e) => setDateInput(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label>Status</label>
                <span className={`status-badge status-${liveStatus}`} data-testid="live-status">
                  {formatStatusLabel(liveStatus)}
                </span>
              </div>
            </div>

            <ul className="steps-list">
              {steps.map((step) => (
                <li key={step.id} className="step-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={completedSteps.includes(step.id)}
                      onChange={() => toggleStep(step.id)}
                    />
                    <span>{step.label}</span>
                  </label>
                </li>
              ))}
            </ul>

            <div className="field">
              <label htmlFor="additional-info">Additional remarks / tasks</label>
              <textarea
                id="additional-info"
                rows={5}
                value={additionalInfo}
                onChange={(e) => setAdditionalInfo(e.target.value)}
                placeholder="Please enter any other important notes for the release"
              />
            </div>

            <div className="form-footer">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save ✓'}
              </button>
            </div>
          </form>
        </section>
      )}

      {passphraseModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Write passphrase">
          <div className="modal-card">
            <h2 className="modal-title">Write Passphrase Required</h2>
            <p className="modal-desc">
              Enter the workspace write passphrase to save or delete releases. It is kept only in
              memory for this tab session.
            </p>
            {passphraseError && (
              <div className="alert-error" role="alert">
                {passphraseError}
              </div>
            )}
            <form onSubmit={(e) => void handlePassphraseSubmit(e)}>
              <div className="field">
                <label htmlFor="write-passphrase">Passphrase</label>
                <input
                  id="write-passphrase"
                  type="password"
                  value={passphraseInput}
                  onChange={(e) => setPassphraseInput(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handlePassphraseCancel}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  Unlock &amp; Retry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
