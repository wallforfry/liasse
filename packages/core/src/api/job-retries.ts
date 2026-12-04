import { TOMBSTONE_STATUS } from '@liasse/contract/domain';
import { eq } from 'drizzle-orm';
import { consolidateJob, queueManualRun } from '../consolidation/schedule.ts';
import type { JsonObject } from '../db/columns.ts';
import { documents } from '../db/schema/documents.ts';
import { hindsightSyncJob } from '../hindsight/sync-job.ts';
import { deleteFileJob } from '../ingest/delete-file-job.ts';
import { writeIfLive } from '../ingest/live-write.ts';
import { processDocumentJob } from '../ingest/process-document-job.ts';
import { retryFailedDocument } from '../ingest/requeue-failed.ts';
import { enqueue } from '../jobs/enqueue.ts';
import type { JobKind, JobTransaction } from '../jobs/kinds.ts';
import { detectLinksJob } from '../knowledge/jobs.ts';
import {
  reclassifyDocumentJob,
  reextractDocumentJob,
  reindexDocumentJob,
} from '../pipeline/jobs.ts';
import { requestReclassification } from '../pipeline/request-reclassification.ts';
import { requestReextraction } from '../pipeline/request-reextraction.ts';
import { queuePollNow, sourcePollJob } from '../sources/schedule.ts';
import { readSource } from '../sources/store.ts';
import type { ApiContext } from './context.ts';

/** A new job, or one doing the same work already waiting; or why the retry is refused. */
export type RetryOutcome = { readonly queued: boolean } | { readonly refused: string };

/** The transaction that holds the failed job: every retry writes in it, and commits with its removal. */
export interface RetryContext extends Pick<ApiContext, 'features'> {
  readonly tx: JobTransaction;
}

type Retry = (context: RetryContext, payload: unknown) => Promise<RetryOutcome>;

const QUEUED: RetryOutcome = { queued: true };
const DOCUMENT_GONE: RetryOutcome = { refused: 'Its document was deleted.' };

const withPayload =
  <Payload extends JsonObject>(
    kind: JobKind<Payload>,
    retry: (context: RetryContext, payload: Payload) => Promise<RetryOutcome>,
  ): Retry =>
  async (context, payload) => {
    const parsed = kind.schema.safeParse(payload);
    if (!parsed.success) return { refused: 'Its payload does not match its kind.' };
    return retry(context, parsed.data);
  };

// Queued under the row lock of the document: a deletion either came first, and the retry
// is refused, or comes after, and the job finds a tombstone and leaves it alone.
const enqueueForLiveDocument = <Payload extends { readonly documentId: string } & JsonObject>(
  kind: JobKind<Payload>,
): Retry =>
  withPayload(kind, async ({ tx }, payload) => {
    const outcome = await writeIfLive(tx, payload.documentId, (inner) =>
      enqueue(inner, { kind, payload }),
    );
    return outcome.written ? QUEUED : DOCUMENT_GONE;
  });

const retryProcessing = withPayload(processDocumentJob, async ({ tx }, { documentId }) => {
  const outcome = await retryFailedDocument(tx, documentId);
  if (outcome === 'queued') return QUEUED;
  if (outcome === 'not_found') return DOCUMENT_GONE;
  return { refused: 'Its document is no longer failed, or is already queued again.' };
});

const NOT_SETTLED: RetryOutcome = {
  refused: 'Its document is not settled, or another change of its type or values is pending.',
};

const retryReextraction = withPayload(reextractDocumentJob, async ({ tx }, { documentId }) => {
  const outcome = await requestReextraction(tx, documentId);
  if (outcome === 'queued') return QUEUED;
  return outcome === 'not_found' ? DOCUMENT_GONE : NOT_SETTLED;
});

// A document whose type is no longer the one rejected was set another type since: the
// reclassification asked for no longer applies.
const retryReclassification = withPayload(reclassifyDocumentJob, async ({ tx }, payload) => {
  const outcome = await requestReclassification(tx, payload.documentId, {
    newType: payload.newType,
    keepHint: true,
    onlyIf: ({ typeId }) => typeId === payload.rejectedTypeId,
  });
  if (outcome === 'queued') return QUEUED;
  if (outcome === 'not_found') return DOCUMENT_GONE;
  return {
    refused: 'Its document is not settled, its type changed since, or another change is pending.',
  };
});

const retryFileRemoval = withPayload(deleteFileJob, async ({ tx }, payload) => {
  const [document] = await tx
    .select({ status: documents.status, fileDeletedAt: documents.fileDeletedAt })
    .from(documents)
    .where(eq(documents.id, payload.documentId));
  if (document?.status !== TOMBSTONE_STATUS || document.fileDeletedAt !== null) {
    return { refused: 'Its document owes no file removal any more.' };
  }
  await enqueue(tx, { kind: deleteFileJob, payload });
  return QUEUED;
});

const retryHindsightSync = withPayload(hindsightSyncJob, async ({ tx, features }, payload) => {
  if (features.queueHindsightSync === undefined) {
    return { refused: 'The Hindsight integration is disabled.' };
  }
  await features.queueHindsightSync(tx, payload.documentId);
  return QUEUED;
});

const retrySourceRun = withPayload(sourcePollJob, async ({ tx }, { sourceId }) => {
  const source = await readSource(tx, sourceId);
  if (source === undefined) return { refused: 'Its source was deleted.' };
  if (!source.enabled) return { refused: 'Its source is disabled: enable it first.' };
  if (source.needsAttention || source.secret === null) {
    return { refused: 'Its source needs its credentials: save or connect it again first.' };
  }
  return { queued: await queuePollNow(tx, sourceId) };
});

// Whatever its trigger, a failed run is retried as a run asked for now; the nightly
// schedule went on when that run started.
const retryConsolidation: Retry = async ({ tx }) => ({ queued: await queueManualRun(tx) });

const RETRIES: Readonly<Record<string, Retry>> = {
  [processDocumentJob.name]: retryProcessing,
  [reextractDocumentJob.name]: retryReextraction,
  [reclassifyDocumentJob.name]: retryReclassification,
  [reindexDocumentJob.name]: enqueueForLiveDocument(reindexDocumentJob),
  [detectLinksJob.name]: enqueueForLiveDocument(detectLinksJob),
  [deleteFileJob.name]: retryFileRemoval,
  [hindsightSyncJob.name]: retryHindsightSync,
  [sourcePollJob.name]: retrySourceRun,
  [consolidateJob.name]: retryConsolidation,
};

/** How a failed job of `kind` is retried: undefined for a kind that cannot be. */
export const retryOf = (kind: string): Retry | undefined =>
  Object.hasOwn(RETRIES, kind) ? RETRIES[kind] : undefined;
