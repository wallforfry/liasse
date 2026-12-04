import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FLAGGED_DOCUMENT } from '../pages/document/flagged-document.fixture.ts';
import {
  errorBody,
  fakeServer,
  json,
  type Request,
  renderApp,
} from '../test/render.test-helper.tsx';
import { REFRESH_MILLISECONDS } from './use-pending-counts.ts';

const change = (index: number) => ({
  id: `chg_01KCHANGE000000000000000${String(index)}`,
  kind: 'merge',
  payload: { source_id: 'typ_a', target_id: 'typ_b', field_mapping: {}, confidence: 0.6 },
  rationale: 'Both are bills.',
  status: 'pending',
  auto: false,
  created_at: '2026-11-15T03:00:00.000Z',
  decided_at: null,
  note: null,
});

interface Waiting {
  readonly reviews: number;
  readonly changes: number;
  readonly truncated?: boolean;
  /** The read of the changes from which their list answers 501, the first being 1. */
  readonly changesUnavailableFrom?: number;
  /** The one read of the changes that answers a 500, the first being 1. */
  readonly changesFailingAt?: number;
}

const changeReads = (requests: readonly Request[]): number =>
  requests.filter(({ path }) => path === '/changes').length;

const library = ({
  reviews,
  changes,
  truncated = false,
  changesUnavailableFrom = Number.POSITIVE_INFINITY,
  changesFailingAt,
}: Waiting) => {
  const server = fakeServer((request) => {
    if (request.path.startsWith(`/documents/${FLAGGED_DOCUMENT.id}`)) return json(FLAGGED_DOCUMENT);
    if (request.path.startsWith('/types')) return json({ types: [] });
    if (request.path === '/changes') {
      if (changeReads(server.requests) >= changesUnavailableFrom) {
        return errorBody(501, 'not_implemented', 'Consolidation is not available.');
      }
      if (changeReads(server.requests) === changesFailingAt) {
        return errorBody(500, 'internal_error', 'Something failed.');
      }
      return json({
        changes: Array.from({ length: changes }, (_, index) => change(index)),
        truncated,
      });
    }
    if (!request.path.startsWith('/documents')) return undefined;
    const query = new URLSearchParams(request.path.split('?')[1]);
    const total = query.get('status') === 'needs_review' ? reviews : 0;
    return json({ documents: [], total, has_more: false });
  });
  return server;
};

const isReviewCount = ({ method, path }: Request): boolean => {
  if (method !== 'GET' || !path.startsWith('/documents?')) return false;
  const query = new URLSearchParams(path.split('?')[1]);
  return query.get('status') === 'needs_review' && query.get('limit') === '1';
};

const reviewCounts = (requests: readonly Request[]): number =>
  requests.filter(isReviewCount).length;

describe('the sidebar', () => {
  it('counts the documents to review and the pending changes beside their screens', async () => {
    const server = library({ reviews: 3, changes: 2 });
    renderApp('/documents', server.fetch);
    const review = await screen.findByRole('link', { name: 'Review (3)' });
    expect(review.getAttribute('href')).toBe('/review');
    const changes = await screen.findByRole('link', { name: 'Changes (2)' });
    expect(changes.getAttribute('href')).toBe('/changes');
    expect(
      server.requests.some(
        ({ path }) => path.includes('status=needs_review') && path.includes('limit=1'),
      ),
    ).toBe(true);
  });

  it('says a truncated list of changes holds more than it counts', async () => {
    renderApp('/documents', library({ reviews: 0, changes: 3, truncated: true }).fetch);
    expect(await screen.findByRole('link', { name: 'Changes (3+)' })).toBeInTheDocument();
  });

  it('shows no count where nothing waits', async () => {
    const server = library({ reviews: 0, changes: 1 });
    renderApp('/documents', server.fetch);
    // The count of changes shows once the counts are read: none is shown for the reviews.
    expect(await screen.findByRole('link', { name: 'Changes (1)' })).toBeInTheDocument();
    expect(server.requests.some(({ path }) => path.includes('status=needs_review'))).toBe(true);
    expect(screen.getByRole('link', { name: 'Review' })).toBeInTheDocument();
  });

  it('counts the review queue as it lists by default, private documents left out', async () => {
    const server = library({ reviews: 3, changes: 0 });
    renderApp('/documents', server.fetch);
    expect(await screen.findByRole('link', { name: 'Review (3)' })).toBeInTheDocument();
    const counted = server.requests.filter(isReviewCount);
    expect(counted.length).toBeGreaterThan(0);
    counted.forEach(({ path }) => {
      expect(new URLSearchParams(path.split('?')[1]).get('private')).toBe('exclude');
    });
  });

  it('counts the review queue again once a review is submitted', async () => {
    const server = library({ reviews: 1, changes: 0 });
    renderApp(`/documents/${FLAGGED_DOCUMENT.id}`, server.fetch);
    const user = userEvent.setup();
    expect(await screen.findByRole('link', { name: 'Review (1)' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Submit review' }));
    await waitFor(() => {
      const submitted = server.requests.findIndex(({ method }) => method === 'PATCH');
      expect(submitted).toBeGreaterThan(-1);
      expect(reviewCounts(server.requests.slice(submitted))).toBeGreaterThan(0);
    });
  });

  it('counts again every 30 seconds', async () => {
    // The counts are read again on a timer: the clock is moved, not waited for.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const server = library({ reviews: 2, changes: 0 });
      renderApp('/documents', server.fetch);
      expect(await screen.findByRole('link', { name: 'Review (2)' })).toBeInTheDocument();
      const first = reviewCounts(server.requests);
      await vi.advanceTimersByTimeAsync(REFRESH_MILLISECONDS);
      await waitFor(() => {
        expect(reviewCounts(server.requests)).toBeGreaterThan(first);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives the count in the tooltip of a collapsed sidebar', async () => {
    renderApp('/documents', library({ reviews: 4, changes: 0 }).fetch);
    const user = userEvent.setup();
    const review = await screen.findByRole('link', { name: 'Review (4)' });
    await user.click(screen.getByRole('button', { name: 'Toggle the sidebar' }));
    await user.hover(review);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Review (4)');
  });

  it('stops counting the changes once their list answers not_implemented, and shows no count', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const server = library({ reviews: 2, changes: 1, changesUnavailableFrom: 2 });
      renderApp('/documents', server.fetch);
      expect(await screen.findByRole('link', { name: 'Changes (1)' })).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(REFRESH_MILLISECONDS);
      expect(await screen.findByRole('link', { name: 'Changes' })).toBeInTheDocument();
      const reads = changeReads(server.requests);
      const counted = reviewCounts(server.requests);
      await vi.advanceTimersByTimeAsync(REFRESH_MILLISECONDS);
      await waitFor(() => {
        expect(reviewCounts(server.requests)).toBeGreaterThan(counted);
      });
      expect(changeReads(server.requests)).toBe(reads);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps counting the changes after a transient error of their list', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const server = library({ reviews: 0, changes: 1, changesFailingAt: 2 });
      renderApp('/documents', server.fetch);
      expect(await screen.findByRole('link', { name: 'Changes (1)' })).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(REFRESH_MILLISECONDS);
      expect(await screen.findByRole('link', { name: 'Changes' })).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(REFRESH_MILLISECONDS);
      expect(await screen.findByRole('link', { name: 'Changes (1)' })).toBeInTheDocument();
      expect(changeReads(server.requests)).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
