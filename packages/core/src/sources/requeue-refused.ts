import { and, asc, eq, exists, isNull, notExists, sql } from 'drizzle-orm';
import { documents } from '../db/schema/documents.ts';
import { documentOrigins } from '../db/schema/sources.ts';
import type { Transaction } from '../ingest/existing-document.ts';
import { pendingProcessingOf } from '../ingest/process-document-job.ts';
import { requeueFailed } from '../ingest/requeue-failed.ts';
import type { PipelineErrorCode } from '../pipeline/errors.ts';

const REFUSED_CODE: PipelineErrorCode = 'source_credentials_refused';

/**
 * Queues again the documents a refusal of the credentials of `sourceId` failed, once the
 * source has credentials again: no run of the source does, since a re-read never queues a
 * failed document. Only those the source still holds, through an origin not marked
 * removed. A document whose failing job has not finished failing yet is left failed, as a
 * retry by a person leaves it. Their watched-folder tries are kept.
 */
export const requeueRefusedDocuments = async (tx: Transaction, sourceId: string): Promise<void> => {
  const refused = await tx
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.status, 'failed'),
        eq(documents.error, REFUSED_CODE),
        exists(
          tx
            .select({ id: documentOrigins.documentId })
            .from(documentOrigins)
            .where(
              and(
                eq(documentOrigins.documentId, documents.id),
                eq(documentOrigins.sourceId, sourceId),
                isNull(documentOrigins.removedAt),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(documents.id));
  // One after the other, in the order of their ids: rows of documents are locked so.
  for (const { id } of refused) {
    await requeueFailed(tx, id, {
      watchRequeues: sql`${documents.watchRequeues}`,
      condition: and(eq(documents.error, REFUSED_CODE), notExists(pendingProcessingOf(tx, id))),
    });
  }
};
