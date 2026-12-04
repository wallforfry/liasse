import type { JobView } from '@liasse/sdk';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage } from '../../api/errors.ts';
import { useClient } from '../../api/session.ts';
import { JOBS_QUERY_KEY } from './jobs-query.ts';

// The jobs, and the document a job worked on, which a cancellation or a retry changes.
const useRefresh = (job: JobView) => {
  const queryClient = useQueryClient();
  return async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: JOBS_QUERY_KEY }),
      ...(job.document_id === null
        ? []
        : [
            queryClient.invalidateQueries({ queryKey: ['document', job.document_id] }),
            queryClient.invalidateQueries({ queryKey: ['documents'] }),
          ]),
    ]);
  };
};

const reportError = (error: unknown): void => {
  toast.error(errorMessage(error));
};

export const useCancelJob = (job: JobView) => {
  const client = useClient();
  const refresh = useRefresh(job);
  return useMutation({
    mutationFn: async () => client.cancelJob(job.id),
    onSuccess: async () => {
      toast.success('The job was cancelled.');
      await refresh();
    },
    onError: reportError,
  });
};

export const useRetryJob = (job: JobView) => {
  const client = useClient();
  const refresh = useRefresh(job);
  return useMutation({
    mutationFn: async () => client.retryJob(job.id),
    onSuccess: async ({ queued }) => {
      toast.success(
        queued ? 'The job was queued again.' : 'A job doing the same work was already waiting.',
      );
      await refresh();
    },
    onError: reportError,
  });
};

export const useDismissJob = (job: JobView) => {
  const client = useClient();
  const refresh = useRefresh(job);
  return useMutation({
    mutationFn: async () => client.dismissJob(job.id),
    onSuccess: async () => {
      toast.success('The failed job was dismissed.');
      await refresh();
    },
    onError: reportError,
  });
};
