import type { JobList, JobRetry, ListJobsOptions } from '@liasse/contract';
import {
  DOCUMENT_JOB_FAILURE_CODES,
  LISTED_JOB_STATUSES,
  MAX_LISTED_JOBS,
} from '@liasse/contract/domain';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { documents } from '../db/schema/documents.ts';
import { jobs, unfinishedJobOfDocument } from '../db/schema/jobs.ts';
import { failDocumentInProgress } from '../ingest/document-failure.ts';
import { processDocumentJob } from '../ingest/process-document-job.ts';
import type { JobTransaction } from '../jobs/kinds.ts';
import { deleteJobRow, listJobRows, lockJobRow, readJobRow } from '../jobs/rows.ts';
import type { ApiContext } from './context.ts';
import { ApiError } from './errors.ts';
import { retryOf } from './job-retries.ts';
import { cancelRefusalOf, jobViewOf, payloadRefsOf } from './job-view.ts';

const jobNotFound = (): ApiError => new ApiError('job_not_found', 'No job has this id.');

// A job that was there but no longer is in the status asked for, or was never there.
const refusalOf = async (db: Database, id: string, refusal: () => ApiError): Promise<ApiError> =>
  (await readJobRow(db, id)) === undefined ? jobNotFound() : refusal();

/** The jobs queued, running or failed, the one created last first. */
export const listJobs = async (
  { db }: Pick<ApiContext, 'db'>,
  { status, kind }: ListJobsOptions,
): Promise<JobList> => {
  const rows = await listJobRows(db, {
    statuses: status === undefined ? LISTED_JOB_STATUSES : [status],
    kind,
    limit: MAX_LISTED_JOBS + 1,
  });
  return {
    jobs: rows.slice(0, MAX_LISTED_JOBS).flatMap((row) => jobViewOf(row) ?? []),
    truncated: rows.length > MAX_LISTED_JOBS,
  };
};

const notCancellable = (message: string): ApiError => new ApiError('job_not_cancellable', message);

const NOT_QUEUED = 'Only a queued job can be cancelled: a running one ends on its own.';

// Taken before the job: a deletion holds the row of the document, then deletes its queued
// jobs, and this would otherwise wait for it in the other order.
const lockDocumentRow = async (tx: JobTransaction, documentId: string): Promise<void> => {
  await tx
    .select({ id: documents.id })
    .from(documents)
    .where(eq(documents.id, documentId))
    .for('update');
};

// The document of a cancelled processing ends failed, as when the queue fails the job,
// unless another processing of it is still queued or running.
const failCancelledProcessing = async (tx: JobTransaction, documentId: string): Promise<void> => {
  const pending = await tx.$count(
    jobs,
    and(eq(jobs.kind, processDocumentJob.name), unfinishedJobOfDocument(documentId)),
  );
  if (pending > 0) return;
  await failDocumentInProgress(tx, documentId, DOCUMENT_JOB_FAILURE_CODES.cancelled);
};

/**
 * Removes a queued job, before any worker claims it: one that runs is never interrupted.
 * The processing of a document that is cancelled fails the document.
 */
export const cancelJob = async ({ db }: Pick<ApiContext, 'db'>, id: string): Promise<void> => {
  const row = await readJobRow(db, id);
  if (row === undefined) throw jobNotFound();
  if (row.status !== 'queued') throw notCancellable(NOT_QUEUED);
  const refusal = cancelRefusalOf(row);
  if (refusal !== undefined) throw notCancellable(refusal);
  const documentId =
    row.kind === processDocumentJob.name ? payloadRefsOf(row.payload).documentId : undefined;
  const cancelled = await db.transaction(async (tx) => {
    if (documentId !== undefined) await lockDocumentRow(tx, documentId);
    if (!(await deleteJobRow(tx, id, 'queued'))) return false;
    if (documentId !== undefined) await failCancelledProcessing(tx, documentId);
    return true;
  });
  if (!cancelled) throw await refusalOf(db, id, () => notCancellable(NOT_QUEUED));
};

const notFailed = (action: string) => (): ApiError =>
  new ApiError('job_not_failed', `Only a failed job can be ${action}.`);

/**
 * Queues again the work of a failed job, by the path a person would take to ask for it, and
 * removes the failed job. Refused when that path refuses: what the job worked on changed.
 *
 * The retry is queued in the transaction that holds and removes the failed job, on one
 * connection: two retries of it never both run, and the new job commits with the removal.
 */
export const retryJob = async (
  { db, features }: Pick<ApiContext, 'db' | 'features'>,
  id: string,
): Promise<JobRetry> => {
  const outcome = await db.transaction(async (tx) => {
    const row = await lockJobRow(tx, id, 'failed');
    if (row === undefined) return undefined;
    const retry = retryOf(row.kind);
    if (retry === undefined) {
      throw new ApiError('job_not_retryable', `A ${row.kind} job cannot be retried: dismiss it.`);
    }
    const retried = await retry({ tx, features }, row.payload);
    if ('refused' in retried) {
      throw new ApiError('job_not_retryable', `${retried.refused} Dismiss the job instead.`);
    }
    await deleteJobRow(tx, id, 'failed');
    return { queued: retried.queued };
  });
  if (outcome === undefined) throw await refusalOf(db, id, notFailed('retried'));
  return outcome;
};

/** Removes a failed job, which nothing else removes, without retrying it. */
export const dismissJob = async ({ db }: Pick<ApiContext, 'db'>, id: string): Promise<void> => {
  if (await deleteJobRow(db, id, 'failed')) return;
  throw await refusalOf(db, id, notFailed('dismissed'));
};
