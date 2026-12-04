import type { Source } from '@liasse/sdk';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage } from '../../api/errors.ts';
import { useClient } from '../../api/session.ts';
import { POLL_MILLISECONDS } from '../../lib/processing.ts';
import { SOURCES_QUERY_KEY, sourcesQuery } from './sources-query.ts';

const useRefreshSources = () => {
  const queryClient = useQueryClient();
  return async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: SOURCES_QUERY_KEY });
  };
};

/** Turns a source on or off; like any save of a mailbox, it clears the flag of refused credentials. */
export const useToggleSource = (source: Source) => {
  const client = useClient();
  const refresh = useRefreshSources();
  return useMutation({
    mutationFn: async (enabled: boolean) =>
      client.updateSource(source.id, { kind: source.kind, enabled }),
    onSuccess: async (saved) => {
      toast.success(saved.enabled ? 'The source is enabled.' : 'The source is disabled.');
      await refresh();
    },
    onError: (error) => {
      toast.error(errorMessage(error));
    },
  });
};

/** When the last run of a source finished, as `useRunSource` takes it. */
export const lastRunEnd = (source: Source): string | null => source.last_run?.finished_at ?? null;

/** How long a run asked for is followed: a run that fails before it records anything never ends. */
export const RUN_FOLLOW_MILLISECONDS = 10 * 60 * 1000;

const RUN_ANSWERS = {
  queued: 'A run is queued. This card shows what it did once it finishes.',
  due: 'A run was already waiting for a free worker. This card shows what it did once it finishes.',
} as const;

/**
 * Asks for a run now. The variable is `lastRunEnd` of the source when asked: the sources
 * are read again until a run ends after it, for `RUN_FOLLOW_MILLISECONDS` at most, unless
 * the source can no longer run, since disabling it or refusing its credentials drops the
 * queued run. A run already in progress when asked ends the reads too, before the one asked for.
 */
export const useRunSource = (source: Source) => {
  const client = useClient();
  const refresh = useRefreshSources();
  const run = useMutation({
    mutationFn: async (_lastEnd: string | null) => client.runSource(source.id),
    onSuccess: async ({ queued }) => {
      toast.success(queued ? RUN_ANSWERS.queued : RUN_ANSWERS.due);
      await refresh();
    },
    onError: (error) => {
      toast.error(errorMessage(error));
    },
  });
  const awaited =
    run.isSuccess &&
    run.variables === lastRunEnd(source) &&
    source.enabled &&
    !source.needs_attention;
  useQuery({
    ...sourcesQuery(client),
    enabled: awaited,
    refetchInterval: () =>
      Date.now() - run.submittedAt < RUN_FOLLOW_MILLISECONDS ? POLL_MILLISECONDS : false,
  });
  return run;
};

/**
 * Checks a source. The variable is the `updated_at` of the source checked: a result only
 * describes that version, not one saved or connected again since.
 */
export const useCheckSource = (id: string) => {
  const client = useClient();
  return useMutation({ mutationFn: async (_checked: string) => client.checkSource(id) });
};

export const useDeleteSource = (id: string) => {
  const client = useClient();
  const refresh = useRefreshSources();
  return useMutation({
    mutationFn: async () => client.deleteSource(id),
    onSuccess: async () => {
      toast.success('The source was deleted.');
      await refresh();
    },
    onError: (error) => {
      toast.error(errorMessage(error));
    },
  });
};
