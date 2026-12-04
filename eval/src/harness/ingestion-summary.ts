import { type Database, documents } from '@liasse/core/db';
import { inArray } from 'drizzle-orm';
import type { Corpus } from '../schema/index.ts';
import type { CorpusIds } from './ingest.ts';
import type { IngestionSummary } from './report.ts';

const UNFINISHED = ['failed', 'needs_review'] as const;

const isUnfinished = (status: string): boolean =>
  UNFINISHED.some((unfinished) => unfinished === status);

/** What became of each document of the corpus, read from the rows of the instance. */
export const summarizeIngestion = async (
  db: Database,
  corpus: Corpus,
  ids: CorpusIds,
): Promise<IngestionSummary> => {
  const placed = corpus.documents.flatMap(({ id }) => {
    const liasseId = ids.liasseOf(id);
    return liasseId === undefined ? [] : [{ id, liasseId }];
  });
  const rows = await db
    .select({ id: documents.id, status: documents.status, confidence: documents.confidence })
    .from(documents)
    .where(
      inArray(
        documents.id,
        placed.map(({ liasseId }) => liasseId),
      ),
    );
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  const states = placed.map(({ id, liasseId }) => ({ id, row: rowOf.get(liasseId) }));
  return {
    not_found: corpus.documents
      .filter(({ id }) => ids.liasseOf(id) === undefined)
      .map(({ id }) => id),
    unfinished: states.flatMap(({ id, row }) => {
      if (row === undefined) return [{ id, status: 'missing' }];
      return isUnfinished(row.status) ? [{ id, status: row.status }] : [];
    }),
    settled: states.flatMap(({ id, row }) =>
      row === undefined ? [] : [{ id, status: row.status, confidence: row.confidence }],
    ),
  };
};
