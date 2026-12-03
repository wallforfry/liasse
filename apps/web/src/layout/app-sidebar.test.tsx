import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeServer, json, renderApp } from '../test/render.test-helper.tsx';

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
}

const library = ({ reviews, changes, truncated = false }: Waiting) =>
  fakeServer((request) => {
    if (request.path.startsWith('/types')) return json({ types: [] });
    if (request.path === '/changes') {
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
});
