import type { LiasseClient } from '@liasse/sdk';
import { queryOptions } from '@tanstack/react-query';

export const SOURCES_QUERY_KEY = ['sources'] as const;

export const sourceQueryKey = (id: string) => [...SOURCES_QUERY_KEY, id] as const;

/** The list of the sources page, shared by every observer of it. */
export const sourcesQuery = (client: LiasseClient) =>
  queryOptions({
    queryKey: SOURCES_QUERY_KEY,
    queryFn: async () => (await client.listSources()).sources,
  });
