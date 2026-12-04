import type { ListDocumentsOptions } from '@liasse/contract';
import { useQuery } from '@tanstack/react-query';
import { useClient } from '../api/session.ts';
import { CHANGES_PATH, REVIEW_PATH } from './navigation.ts';

// The options the review queue lists with by default, so the count is the queue it opens.
const REVIEW_COUNT_OPTIONS = {
  status: 'needs_review',
  private: 'exclude',
  limit: 1,
} as const satisfies ListDocumentsOptions;

// Documents reach the queue, and changes the registry, from uploads, sources and jobs
// this screen does not follow.
export const REFRESH_MILLISECONDS = 30_000;

const shownCount = (count: number, more: boolean): string | undefined =>
  count === 0 ? undefined : `${String(count)}${more ? '+' : ''}`;

/**
 * What waits for the person, by the path of the screen that handles it: the documents
 * to review and the pending changes, undefined while unknown or when none waits. The
 * queries sit under the keys the screens invalidate, `documents` and `changes`, so a
 * decision taken there reads the counts again.
 */
export const usePendingCounts = (): Readonly<Record<string, string | undefined>> => {
  const client = useClient();
  const reviews = useQuery({
    queryKey: ['documents', 'review-count', REVIEW_COUNT_OPTIONS],
    queryFn: async () => client.listDocuments(REVIEW_COUNT_OPTIONS),
    select: ({ total }) => shownCount(total, false),
    refetchInterval: REFRESH_MILLISECONDS,
  });
  // The changes screen lists them with the same key: one request serves both. A server
  // without consolidation answers 501 to every read, so an error ends the polling.
  const changes = useQuery({
    queryKey: ['changes'],
    queryFn: async () => client.listChanges(),
    select: ({ changes: pending, truncated }) => shownCount(pending.length, truncated),
    refetchInterval: ({ state }) => (state.status === 'error' ? false : REFRESH_MILLISECONDS),
  });
  return {
    [REVIEW_PATH]: reviews.data,
    [CHANGES_PATH]: changes.isError ? undefined : changes.data,
  };
};
