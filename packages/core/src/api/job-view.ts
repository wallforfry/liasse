import type { JobView } from '@liasse/contract';
import { type JobStatus, type ListedJobStatus, LISTED_JOB_STATUSES } from '@liasse/contract/domain';
import { z } from 'zod';
import { consolidateJob } from '../consolidation/schedule.ts';
import { processDocumentJob } from '../ingest/process-document-job.ts';
import type { JobRow } from '../jobs/rows.ts';
import { sourcePollJob } from '../sources/schedule.ts';
import { retryOf } from './job-retries.ts';

const payloadRefs = z.object({
  documentId: z.string().min(1).optional().catch(undefined),
  sourceId: z.string().min(1).optional().catch(undefined),
  trigger: z.string().optional().catch(undefined),
});

/** What a stored payload names, each part left out when it does not hold one. */
export const payloadRefsOf = (payload: unknown): z.output<typeof payloadRefs> =>
  payloadRefs.safeParse(payload).data ?? {};

/**
 * Why a queued job may not be cancelled, or undefined when it may: a run of a source and
 * the nightly consolidation each queue the next one of a schedule, which deleting the job
 * would break until the next start.
 */
export const cancelRefusalOf = ({ kind, payload }: Pick<JobRow, 'kind' | 'payload'>) => {
  if (kind === sourcePollJob.name) {
    return 'A run of a source keeps its schedule: disable the source to stop its runs.';
  }
  if (kind === consolidateJob.name && payloadRefsOf(payload).trigger === 'nightly') {
    return 'The nightly consolidation is the schedule of the next runs: it cannot be cancelled.';
  }
  return undefined;
};

const isCancellable = (row: JobRow): boolean =>
  row.status === 'queued' && cancelRefusalOf(row) === undefined;

const isRetryable = (row: JobRow): boolean =>
  row.status === 'failed' && retryOf(row.kind) !== undefined;

const isListedStatus = (status: JobStatus): status is ListedJobStatus =>
  LISTED_JOB_STATUSES.some((listed) => listed === status);

/** The view of a job the listing answers; undefined for a job that succeeded. */
export const jobViewOf = (row: JobRow): JobView | undefined => {
  const { status } = row;
  if (!isListedStatus(status)) return undefined;
  const refs = payloadRefsOf(row.payload);
  return {
    id: row.id,
    kind: row.kind,
    status,
    attempts: row.attempts,
    max_attempts: row.maxAttempts,
    run_after: row.runAfter.toISOString(),
    created_at: row.createdAt.toISOString(),
    last_error: row.lastError,
    document_id: refs.documentId ?? null,
    source_id: refs.sourceId ?? null,
    cancellable: isCancellable(row),
    cancel_fails_document: isCancellable(row) && row.kind === processDocumentJob.name,
    retryable: isRetryable(row),
  };
};
