import type { JobView } from '@liasse/sdk';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { POLL_MILLISECONDS } from '../../lib/processing.ts';
import {
  type Answer,
  errorBody,
  fakeServer,
  json,
  renderApp,
} from '../../test/render.test-helper.tsx';

const FAILED: JobView = {
  id: 'job_failed',
  kind: 'reindex_document',
  status: 'failed',
  attempts: 3,
  max_attempts: 3,
  run_after: '2026-11-14T08:30:00.000Z',
  created_at: '2026-11-14T08:00:00.000Z',
  last_error: 'Synthetic failure of the embedder',
  document_id: 'doc_synthetic',
  source_id: null,
  cancellable: false,
  cancel_fails_document: false,
  retryable: true,
};

const QUEUED: JobView = {
  ...FAILED,
  id: 'job_queued',
  kind: 'process_document',
  status: 'queued',
  attempts: 0,
  last_error: null,
  cancellable: true,
  cancel_fails_document: true,
  retryable: false,
};

const RUNNING: JobView = {
  ...QUEUED,
  id: 'job_running',
  kind: 'source_poll',
  status: 'running',
  document_id: null,
  source_id: 'src_synthetic',
  cancellable: false,
  cancel_fails_document: false,
};

const isListing = (request: { method: string; path: string }): boolean =>
  request.method === 'GET' && request.path.startsWith('/jobs');

const listing =
  (jobs: readonly JobView[]): Answer =>
  (request) =>
    isListing(request) ? json({ jobs, truncated: false }) : undefined;

// The jobs the server lists, one answer per read, the last one repeated.
const jobReads = (...answers: readonly (readonly JobView[])[]): Answer => {
  const reads = { count: 0 };
  return (request) => {
    if (!isListing(request)) return undefined;
    const jobs = answers[Math.min(reads.count, answers.length - 1)] ?? [];
    reads.count += 1;
    return json({ jobs, truncated: false });
  };
};

const actions: Answer = (request) => {
  if (request.method === 'POST' && request.path.endsWith('/retry')) {
    return json({ queued: true }, 202);
  }
  if (request.path.startsWith('/jobs/')) return new Response(null, { status: 204 });
  return undefined;
};

const sent = (requests: readonly { method: string; path: string }[], method: string) =>
  requests.filter((request) => request.method === method).map(({ path }) => path);

const listings = (requests: readonly { method: string; path: string }[]) =>
  sent(requests, 'GET').filter((path) => path.startsWith('/jobs')).length;

describe('the jobs page', () => {
  it('lists each job with its kind, status, attempts, dates, document and error', async () => {
    renderApp('/jobs', fakeServer(listing([FAILED])).fetch);
    const row = (await screen.findByText('reindex_document')).closest('tr');
    if (row === null) throw new Error('Expected the job in a table row');
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      'reindex_document',
      'failed',
      '3/3',
      '2026-11-14 08:00 UTC',
      '2026-11-14 08:30 UTC',
      'doc_synthetic',
      'Synthetic failure of the embedder',
      'RetryDismiss',
    ]);
    expect(within(row).getByRole('link', { name: 'doc_synthetic' })).toHaveAttribute(
      'href',
      '/documents/doc_synthetic',
    );
    expect(within(row).getByTitle('Synthetic failure of the embedder')).toBeInTheDocument();
  });

  it('offers only what the server allows for each job', async () => {
    renderApp('/jobs', fakeServer(listing([QUEUED, RUNNING, FAILED])).fetch);
    expect(
      await screen.findByRole('button', { name: 'Cancel process_document job_queued' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /source_poll/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry reindex_document job_failed' })).toBeEnabled();
    expect(screen.getAllByRole('button', { name: /^(Cancel|Retry|Dismiss) / })).toHaveLength(3);
  });

  it('lists the jobs of the status chosen', async () => {
    const server = fakeServer(listing([FAILED]));
    renderApp('/jobs', server.fetch);
    await screen.findByText('reindex_document');
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Failed' }));
    await waitFor(() => {
      expect(sent(server.requests, 'GET')).toContain('/jobs?status=failed');
    });
    expect(sent(server.requests, 'GET')).toContain('/jobs');
  });

  it('cancels a processing only after the confirmation, then lists again', async () => {
    const cancelled = { done: false };
    const server = fakeServer(
      (request) => {
        if (request.method !== 'POST') return undefined;
        cancelled.done = true;
        return new Response(null, { status: 204 });
      },
      (request) =>
        isListing(request)
          ? json({ jobs: cancelled.done ? [] : [QUEUED], truncated: false })
          : undefined,
    );
    renderApp('/jobs', server.fetch);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Cancel process_document job_queued' }),
    );
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/marked failed/)).toBeInTheDocument();
    expect(sent(server.requests, 'POST')).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel processing' }));
    expect(await screen.findByText('The job was cancelled.')).toBeInTheDocument();
    expect(sent(server.requests, 'POST')).toEqual(['/jobs/job_queued/cancel']);
    expect(await screen.findByText('No job is queued, running or failed.')).toBeInTheDocument();
  });

  it('cancels at once a job whose cancellation fails no document', async () => {
    const consolidation: JobView = {
      ...QUEUED,
      id: 'job_consolidate',
      kind: 'consolidate',
      document_id: null,
      cancel_fails_document: false,
    };
    const server = fakeServer(actions, listing([consolidation]));
    renderApp('/jobs', server.fetch);
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Cancel consolidate job_consolidate' }));
    expect(await screen.findByText('The job was cancelled.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(sent(server.requests, 'POST')).toEqual(['/jobs/job_consolidate/cancel']);
  });

  it('reads the jobs again while one is queued or running, and stops once none is', async () => {
    // The page reads the jobs again on a timer: the clock is moved, not waited for.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const server = fakeServer(jobReads([QUEUED], [FAILED]));
      renderApp('/jobs', server.fetch);
      expect(await screen.findByText('process_document')).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS);
      expect(await screen.findByText('reindex_document')).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(POLL_MILLISECONDS * 3);
      expect(listings(server.requests)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries and dismisses a failed job, then lists again', async () => {
    const server = fakeServer(actions, listing([FAILED]));
    renderApp('/jobs', server.fetch);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Retry reindex_document job_failed' }),
    );
    expect(await screen.findByText('The job was queued again.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss reindex_document job_failed' }));
    expect(await screen.findByText('The failed job was dismissed.')).toBeInTheDocument();
    expect(sent(server.requests, 'POST')).toEqual(['/jobs/job_failed/retry']);
    expect(sent(server.requests, 'DELETE')).toEqual(['/jobs/job_failed']);
    await waitFor(() => {
      expect(listings(server.requests)).toBe(3);
    });
  });

  it('shows the refusal of a retry', async () => {
    const refusing: Answer = (request) =>
      request.path.endsWith('/retry')
        ? errorBody(400, 'job_not_retryable', 'Its document was deleted. Dismiss the job instead.')
        : undefined;
    renderApp('/jobs', fakeServer(refusing, listing([FAILED])).fetch);
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Retry reindex_document job_failed' }));
    expect(
      await screen.findByText('Its document was deleted. Dismiss the job instead.'),
    ).toBeInTheDocument();
  });

  it('says when no job is listed', async () => {
    renderApp('/jobs', fakeServer(listing([])).fetch);
    expect(await screen.findByText('No job is queued, running or failed.')).toBeInTheDocument();
  });

  it('shows a refusal of the listing', async () => {
    const refused: Answer = (request) =>
      request.path.startsWith('/jobs') ? errorBody(500, 'internal_error', 'Failed.') : undefined;
    renderApp('/jobs', fakeServer(refused).fetch);
    expect(await screen.findByText('The jobs could not be listed')).toBeInTheDocument();
  });
});
