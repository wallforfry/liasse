import { DOCUMENT_JOB_FAILURE_CODES } from '@liasse/contract/domain';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { documentEvents } from '../db/schema/document-events.ts';
import { PIPELINE_PROVENANCE_KEY } from '../domain/provenance.ts';
import { insertSyntheticDocument } from '../testing/fixtures.ts';
import { createPipelineHarness, type PipelineHarness } from './harness.test-helper.ts';
import { resettleFlaggedDocuments } from './resettle-flagged.ts';

const typed = (outcome: 'existing' | 'untyped') => ({
  [PIPELINE_PROVENANCE_KEY]: { type: { model: 'fake', confidence: 0.9, outcome } },
});

describe('resettleFlaggedDocuments', () => {
  let harness: PipelineHarness;

  beforeAll(async () => {
    harness = await createPipelineHarness();
  });

  afterEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.dispose();
  });

  const flagged = async (
    confidence: number | null,
    extra: Partial<Parameters<typeof insertSyntheticDocument>[1]> = {},
  ): Promise<string> =>
    (
      await insertSyntheticDocument(harness.db, {
        status: 'needs_review',
        confidence,
        provenance: typed('existing'),
        ...extra,
      })
    ).id;

  const statusOf = async (id: string) => (await harness.document(id)).status;

  const resettle = (confidenceThreshold: number) =>
    resettleFlaggedDocuments(
      harness.deps({ settings: { ...harness.deps().settings, confidenceThreshold } }),
    );

  it('settles what a lowered threshold no longer flags, and logs it', async () => {
    const now = await flagged(0.5);
    const still = await flagged(0.3);
    expect(await resettle(0.4)).toBe(1);
    expect(await statusOf(now)).toBe('indexed');
    expect(await statusOf(still)).toBe('needs_review');
    const events = await harness.db
      .select()
      .from(documentEvents)
      .where(eq(documentEvents.documentId, now));
    expect(events).toMatchObject([{ stage: 'indexing', outcome: 'succeeded', status: 'indexed' }]);
  });

  it('settles by the threshold of the saved settings, not the one it was built with', async () => {
    await harness.saveConfidenceThreshold(0.4);
    const id = await flagged(0.5);
    expect(await resettle(0.9)).toBe(1);
    expect(await statusOf(id)).toBe('indexed');
  });

  it('keeps the flags the threshold does not decide', async () => {
    const reextraction = await flagged(0.9, { error: DOCUMENT_JOB_FAILURE_CODES.reextraction });
    const untyped = await flagged(0.9, { provenance: typed('untyped') });
    const owed = await flagged(null);
    expect(await resettle(0.1)).toBe(0);
    for (const id of [reextraction, untyped, owed]) expect(await statusOf(id)).toBe('needs_review');
  });

  it('never flags a document, whatever the threshold', async () => {
    const { id } = await insertSyntheticDocument(harness.db, {
      status: 'indexed',
      confidence: 0.5,
      provenance: typed('existing'),
    });
    expect(await resettle(0.95)).toBe(0);
    expect(await statusOf(id)).toBe('indexed');
  });

  it('leaves alone the documents not in review, even those the threshold clears', async () => {
    const statuses = ['classified', 'failed', 'indexed'] as const;
    const ids = await Promise.all(
      statuses.map(
        async (status) =>
          (
            await insertSyntheticDocument(harness.db, {
              status,
              confidence: 0.9,
              provenance: typed('existing'),
            })
          ).id,
      ),
    );
    expect(await resettle(0.1)).toBe(0);
    expect(await Promise.all(ids.map(statusOf))).toEqual(statuses);
    expect(await harness.db.select().from(documentEvents)).toEqual([]);
  });

  it('goes through a queue longer than one batch', async () => {
    const ids = await Promise.all(Array.from({ length: 105 }, () => flagged(0.5)));
    expect(await resettle(0.4)).toBe(105);
    const statuses = await Promise.all(ids.map(statusOf));
    expect(statuses.every((status) => status === 'indexed')).toBe(true);
  });
});
