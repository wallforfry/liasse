import type { DocumentStatus } from '@liasse/contract/domain';
import { documents } from '@liasse/core/db';
import { createTestDatabase, type TestDatabase } from '@liasse/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadCorpus } from '../corpus.ts';
import type { Corpus } from '../schema/index.ts';
import type { CorpusIds } from './ingest.ts';
import { summarizeIngestion } from './ingestion-summary.ts';

describe('summarizeIngestion', () => {
  let database: TestDatabase;
  let corpus: Corpus;

  beforeAll(async () => {
    [database, corpus] = await Promise.all([createTestDatabase(), loadCorpus()]);
  });

  afterAll(async () => {
    await database.dispose();
  });

  const insertDocument = async (
    name: string,
    status: DocumentStatus,
    confidence: number | null,
  ): Promise<string> => {
    const [row] = await database.db
      .insert(documents)
      .values({
        sha256: `synthetic-sha256-${name}`,
        storageKey: `synthetic/${name}`,
        mime: 'application/pdf',
        originalName: `${name}.pdf`,
        source: 'api',
        status,
        confidence,
      })
      .returning({ id: documents.id });
    if (row === undefined) throw new Error('the insert returned no row');
    return row.id;
  };

  const idsOf = (placed: ReadonlyMap<string, string>): CorpusIds => ({
    liasseOf: (corpusId) => placed.get(corpusId),
    corpusOf: () => undefined,
    duplicateOf: () => null,
  });

  const corpusIdAt = (index: number): string => {
    const id = corpus.documents[index]?.id;
    if (id === undefined) throw new Error(`the corpus has no document ${String(index)}`);
    return id;
  };

  it('reports the status and the confidence each document was settled with', async () => {
    const [indexed, review, owed, absent, unplaced] = [
      corpusIdAt(0),
      corpusIdAt(1),
      corpusIdAt(2),
      corpusIdAt(3),
      corpusIdAt(4),
    ] as const;
    const placed = new Map([
      [indexed, await insertDocument('indexed', 'indexed', 0.75)],
      [review, await insertDocument('review', 'needs_review', 0.25)],
      [owed, await insertDocument('owed', 'failed', null)],
      [absent, 'doc_00000000000000000000000000'],
    ]);
    const sample = { ...corpus, documents: corpus.documents.slice(0, 5) };

    const summary = await summarizeIngestion(database.db, sample, idsOf(placed));

    expect(summary.settled).toEqual([
      { id: indexed, status: 'indexed', confidence: 0.75 },
      { id: review, status: 'needs_review', confidence: 0.25 },
      { id: owed, status: 'failed', confidence: null },
    ]);
    expect(summary.unfinished).toEqual([
      { id: review, status: 'needs_review' },
      { id: owed, status: 'failed' },
      { id: absent, status: 'missing' },
    ]);
    expect(summary.not_found).toEqual([unplaced]);
  });
});
