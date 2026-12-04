import { DOCUMENT_JOB_FAILURE_CODES } from '@liasse/contract/domain';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { documents, isLiveDocument } from '../db/schema/documents.ts';
import { readPipelineProvenance } from '../domain/provenance.ts';
import { defineJobKind } from '../jobs/kinds.ts';
import { recordDocumentEvent } from '../processing-log/record.ts';
import { readConfidenceThreshold } from '../settings/store.ts';
import { settledStatus } from './confidence.ts';
import type { PipelineDeps } from './deps.ts';

/**
 * Settles again the documents flagged for review once the confidence threshold changed:
 * queued by the save that changes it, under its new version.
 */
export const resettleFlaggedJob = defineJobKind({
  name: 'resettle_flagged_documents',
  schema: z.object({}),
});

// Each batch is one transaction holding the rows of its documents, in the order of
// their ids, so a long queue never holds every row at once.
const BATCH_SIZE = 100;

interface FlaggedRow {
  readonly id: string;
  readonly confidence: number | null;
  readonly error: string | null;
  readonly provenance: Readonly<Record<string, unknown>>;
}

// A confidence owed by an extraction, or a re-extraction that failed, keeps the flag
// whatever the threshold: only the rule of the confidence and the type moves with it.
const settlesNow = ({ confidence, error, provenance }: FlaggedRow, threshold: number): boolean =>
  confidence !== null &&
  error !== DOCUMENT_JOB_FAILURE_CODES.reextraction &&
  settledStatus(confidence, readPipelineProvenance(provenance).type, threshold) === 'indexed';

const resettleBatch = (
  { db, settings }: Pick<PipelineDeps, 'db' | 'settings'>,
  after: string,
): Promise<{ readonly last: string | undefined; readonly settled: number }> =>
  db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: documents.id,
        confidence: documents.confidence,
        error: documents.error,
        provenance: documents.provenance,
      })
      .from(documents)
      .where(and(isLiveDocument, eq(documents.status, 'needs_review'), gt(documents.id, after)))
      .orderBy(asc(documents.id))
      .limit(BATCH_SIZE)
      .for('no key update');
    // Read after the rows are held, in the order `settle` takes them, documents first.
    const threshold = await readConfidenceThreshold(tx, settings.confidenceThreshold);
    const settled = rows.filter((row) => settlesNow(row, threshold)).map(({ id }) => id);
    if (settled.length > 0) {
      await tx.update(documents).set({ status: 'indexed' }).where(inArray(documents.id, settled));
      for (const id of settled) {
        await recordDocumentEvent(tx, id, {
          stage: 'indexing',
          outcome: 'succeeded',
          status: 'indexed',
        });
      }
    }
    return {
      last: rows.length < BATCH_SIZE ? undefined : rows.at(-1)?.id,
      settled: settled.length,
    };
  });

/**
 * Moves to `indexed` the documents in `needs_review` that the rule of settlement no longer
 * flags with the threshold stored in the settings, read in the transaction of each batch,
 * and answers how many. It never flags a document: a
 * raised threshold leaves the documents a person or the pipeline settled as they are.
 */
export const resettleFlaggedDocuments = async (
  deps: Pick<PipelineDeps, 'db' | 'settings'>,
  after = '',
): Promise<number> => {
  const { last, settled } = await resettleBatch(deps, after);
  return last === undefined ? settled : settled + (await resettleFlaggedDocuments(deps, last));
};
