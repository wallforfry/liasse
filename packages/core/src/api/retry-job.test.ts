import { and, eq, ne } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { JsonObject } from '../db/columns.ts';
import { createDb } from '../db/client.ts';
import { documents } from '../db/schema/documents.ts';
import { jobs } from '../db/schema/jobs.ts';
import { ingestionSources } from '../db/schema/sources.ts';
import { enqueueHindsightSync } from '../hindsight/sync-job.ts';
import type { JobExecutor } from '../jobs/enqueue.ts';
import { insertSyntheticDocument } from '../testing/fixtures.ts';
import { createTestDatabase, type TestDatabase } from '../testing/test-database.ts';
import type { ApiFeatures } from './features.ts';
import { ApiError } from './errors.ts';
import { retryJob } from './jobs.ts';

const queueHindsightSync = async (executor: JobExecutor, documentId: string): Promise<void> => {
  await enqueueHindsightSync(executor, documentId);
};

const refusalOf = async (work: Promise<unknown>): Promise<ApiError> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected an ApiError');
};

describe('retryJob', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase();
  });

  afterAll(async () => {
    await database.dispose();
  });

  beforeEach(async () => {
    await database.db.delete(jobs);
  });

  const context = (features: ApiFeatures = {}) => ({ db: database.db, features });

  const failedJob = async (kind: string, payload: JsonObject): Promise<string> => {
    const [row] = await database.db
      .insert(jobs)
      .values({ kind, payload, status: 'failed', attempts: 3, lastError: 'Synthetic failure' })
      .returning({ id: jobs.id });
    if (row === undefined) throw new Error('The job was not inserted');
    return row.id;
  };

  // Every job but the failed one: what the retry queued.
  const queuedBesides = async (id: string) =>
    (
      await database.db
        .select({ kind: jobs.kind, payload: jobs.payload, status: jobs.status })
        .from(jobs)
        .where(ne(jobs.id, id))
    ).map(({ kind, payload, status }) => ({ kind, payload, status }));

  const stillThere = async (id: string): Promise<boolean> =>
    (await database.db.$count(jobs, eq(jobs.id, id))) === 1;

  const expectRefused = async (id: string, features?: ApiFeatures) => {
    const refusal = await refusalOf(retryJob(context(features), id));
    expect(refusal).toMatchObject({ kind: 'invalid', code: 'job_not_retryable' });
    expect(await stillThere(id)).toBe(true);
    expect(await queuedBesides(id)).toEqual([]);
    return refusal;
  };

  describe('process_document', () => {
    it('processes the failed document again and removes the failed job', async () => {
      const { id: documentId } = await insertSyntheticDocument(database.db, {
        status: 'failed',
        error: 'processing_failed',
      });
      const id = await failedJob('process_document', { documentId });
      expect(await retryJob(context(), id)).toEqual({ queued: true });
      expect(await stillThere(id)).toBe(false);
      expect(await queuedBesides(id)).toEqual([
        { kind: 'process_document', payload: { documentId }, status: 'queued' },
      ]);
      const [document] = await database.db
        .select({ status: documents.status, error: documents.error })
        .from(documents)
        .where(eq(documents.id, documentId));
      expect(document).toEqual({ status: 'received', error: null });
    });

    it('refuses when the document is no longer failed, or was deleted', async () => {
      const { id: indexed } = await insertSyntheticDocument(database.db, { status: 'indexed' });
      const { id: deleted } = await insertSyntheticDocument(database.db, { status: 'deleted' });
      const stale = await failedJob('process_document', { documentId: indexed });
      expect((await expectRefused(stale)).message).toContain('no longer failed');
      await database.db.delete(jobs);
      const gone = await failedJob('process_document', { documentId: deleted });
      expect((await expectRefused(gone)).message).toContain('deleted');
    });
  });

  it('extracts a settled document again, and refuses one on its way', async () => {
    const { id: documentId } = await insertSyntheticDocument(database.db, { status: 'indexed' });
    const id = await failedJob('reextract_document', { documentId });
    expect(await retryJob(context(), id)).toEqual({ queued: true });
    expect(await queuedBesides(id)).toEqual([
      { kind: 'reextract_document', payload: { documentId }, status: 'queued' },
    ]);
    await database.db.delete(jobs);
    const { id: received } = await insertSyntheticDocument(database.db, { status: 'received' });
    await expectRefused(await failedJob('reextract_document', { documentId: received }));
  });

  it('reclassifies a document that still has the rejected type, keeping the hint it left', async () => {
    const { id: documentId } = await insertSyntheticDocument(database.db, {
      status: 'needs_review',
      reclassificationHint: 'a synthetic payslip',
    });
    const payload = { documentId, rejectedTypeId: null, newType: true };
    const id = await failedJob('reclassify_document', payload);
    expect(await retryJob(context(), id)).toEqual({ queued: true });
    expect(await queuedBesides(id)).toEqual([
      { kind: 'reclassify_document', payload, status: 'queued' },
    ]);
    const [document] = await database.db
      .select({ hint: documents.reclassificationHint })
      .from(documents)
      .where(eq(documents.id, documentId));
    expect(document).toEqual({ hint: 'a synthetic payslip' });
  });

  it('refuses a reclassification whose document got another type since', async () => {
    const { id: documentId } = await insertSyntheticDocument(database.db, { status: 'indexed' });
    const id = await failedJob('reclassify_document', {
      documentId,
      rejectedTypeId: 'typ_01JC0000000000000000000000',
      newType: false,
    });
    expect((await expectRefused(id)).message).toContain('type changed');
  });

  it.each(['reindex_document', 'detect_links'])(
    'queues %s again for a live document, and refuses it for a deleted one',
    async (kind) => {
      const { id: documentId } = await insertSyntheticDocument(database.db, { status: 'indexed' });
      const id = await failedJob(kind, { documentId });
      expect(await retryJob(context(), id)).toEqual({ queued: true });
      expect(await queuedBesides(id)).toEqual([
        { kind, payload: { documentId }, status: 'queued' },
      ]);
      await database.db.delete(jobs);
      const { id: deleted } = await insertSyntheticDocument(database.db, { status: 'deleted' });
      await expectRefused(await failedJob(kind, { documentId: deleted }));
    },
  );

  it('queues the removal of a file a tombstone still owes, and refuses it once removed', async () => {
    const { id: documentId } = await insertSyntheticDocument(database.db, { status: 'deleted' });
    const id = await failedJob('delete_file', { documentId });
    expect(await retryJob(context(), id)).toEqual({ queued: true });
    expect(await queuedBesides(id)).toEqual([
      { kind: 'delete_file', payload: { documentId }, status: 'queued' },
    ]);
    await database.db.delete(jobs);
    await database.db
      .update(documents)
      .set({ fileDeletedAt: new Date() })
      .where(eq(documents.id, documentId));
    await expectRefused(await failedJob('delete_file', { documentId }));
    const { id: live } = await insertSyntheticDocument(database.db, { status: 'indexed' });
    await database.db.delete(jobs);
    await expectRefused(await failedJob('delete_file', { documentId: live }));
  });

  it('queues a Hindsight sync through the integration, and refuses it while it is disabled', async () => {
    const { id: documentId } = await insertSyntheticDocument(database.db, { status: 'indexed' });
    const id = await failedJob('hindsight_sync', { documentId });
    expect((await expectRefused(id)).message).toContain('Hindsight');
    expect(await retryJob(context({ queueHindsightSync }), id)).toEqual({ queued: true });
    expect(await queuedBesides(id)).toEqual([
      { kind: 'hindsight_sync', payload: { documentId }, status: 'queued' },
    ]);
    expect(await stillThere(id)).toBe(false);
  });

  describe('source_poll', () => {
    const addSource = async (values: Partial<typeof ingestionSources.$inferInsert> = {}) => {
      const [row] = await database.db
        .insert(ingestionSources)
        .values({
          kind: 'imap',
          name: 'Synthetic mailbox',
          pollIntervalMinutes: 5,
          config: {
            host: 'imap.example.test',
            port: 993,
            security: 'tls',
            username: 'synthetic',
            mailboxes: ['INBOX'],
            start_date: '2026-01-01',
            include_messages_without_attachments: false,
          },
          secret: 'synthetic-sealed-secret',
          ...values,
        })
        .returning({ id: ingestionSources.id });
      if (row === undefined) throw new Error('The source was not inserted');
      return row.id;
    };

    it('runs an enabled source now, and answers false when a run was already due', async () => {
      const sourceId = await addSource();
      const id = await failedJob('source_poll', { sourceId });
      expect(await retryJob(context(), id)).toEqual({ queued: true });
      const again = await failedJob('source_poll', { sourceId });
      expect(await retryJob(context(), again)).toEqual({ queued: false });
      expect(await stillThere(again)).toBe(false);
      expect(
        await database.db.$count(
          jobs,
          and(eq(jobs.kind, 'source_poll'), eq(jobs.status, 'queued')),
        ),
      ).toBe(1);
    });

    it('refuses a deleted, disabled or refused source', async () => {
      const sources = [
        'src_01JC0000000000000000000000',
        await addSource({ enabled: false }),
        await addSource({ needsAttention: true }),
      ];
      const messages = [];
      for (const sourceId of sources) {
        await database.db.delete(jobs);
        messages.push((await expectRefused(await failedJob('source_poll', { sourceId }))).message);
      }
      expect(messages).toEqual([
        expect.stringContaining('deleted'),
        expect.stringContaining('disabled'),
        expect.stringContaining('credentials'),
      ]);
    });
  });

  it('retries a failed consolidation as a run asked for now, whatever its trigger', async () => {
    const id = await failedJob('consolidate', { trigger: 'nightly' });
    expect(await retryJob(context(), id)).toEqual({ queued: true });
    expect(await queuedBesides(id)).toEqual([
      { kind: 'consolidate', payload: { trigger: 'manual' }, status: 'queued' },
    ]);
    const again = await failedJob('consolidate', { trigger: 'batch' });
    expect(await retryJob(context(), again)).toEqual({ queued: false });
  });

  it('refuses a job that did not fail, one of an unknown kind, and an unknown job', async () => {
    const [queued] = await database.db
      .insert(jobs)
      .values({ kind: 'detect_links', payload: { documentId: 'doc_x' } })
      .returning({ id: jobs.id });
    expect(await refusalOf(retryJob(context(), queued?.id ?? ''))).toMatchObject({
      code: 'job_not_failed',
    });
    const unknown = await failedJob('synthetic_unknown', {});
    expect(await refusalOf(retryJob(context(), unknown))).toMatchObject({
      code: 'job_not_retryable',
    });
    expect(await refusalOf(retryJob(context(), 'job_01JC0000000000000000000000'))).toMatchObject({
      kind: 'not_found',
      code: 'job_not_found',
    });
  });

  it('refuses a payload that does not match its kind', async () => {
    await expectRefused(await failedJob('reindex_document', { document: 'doc_x' }));
  });

  // The failed job is held by a transaction: a retry that wrote through another connection
  // of the pool would wait for one while every connection waits for it.
  it('retries a job of every kind on a pool of one connection', async () => {
    const single = createDb(database.url, { maxConnections: 1 });
    try {
      const { id: failed } = await insertSyntheticDocument(database.db, { status: 'failed' });
      const { id: settled } = await insertSyntheticDocument(database.db, { status: 'indexed' });
      const { id: tombstone } = await insertSyntheticDocument(database.db, { status: 'deleted' });
      const [source] = await database.db
        .insert(ingestionSources)
        .values({
          kind: 'imap',
          name: 'Synthetic mailbox',
          pollIntervalMinutes: 5,
          config: {
            host: 'imap.example.test',
            port: 993,
            security: 'tls',
            username: 'synthetic',
            mailboxes: ['INBOX'],
            start_date: '2026-01-01',
            include_messages_without_attachments: false,
          },
          secret: 'synthetic-sealed-secret',
        })
        .returning({ id: ingestionSources.id });
      const failedJobs = [
        await failedJob('process_document', { documentId: failed }),
        await failedJob('reextract_document', { documentId: settled }),
        await failedJob('reindex_document', { documentId: settled }),
        await failedJob('detect_links', { documentId: settled }),
        await failedJob('delete_file', { documentId: tombstone }),
        await failedJob('hindsight_sync', { documentId: settled }),
        await failedJob('source_poll', { sourceId: source?.id ?? '' }),
        await failedJob('consolidate', { trigger: 'batch' }),
      ];
      const features: ApiFeatures = { queueHindsightSync };
      for (const id of failedJobs) {
        expect(await retryJob({ db: single.db, features }, id)).toEqual({ queued: true });
      }
      const reclassified = await failedJob('reclassify_document', {
        documentId: settled,
        rejectedTypeId: null,
        newType: false,
      });
      await database.db.delete(jobs).where(eq(jobs.kind, 'reextract_document'));
      expect(await retryJob({ db: single.db, features }, reclassified)).toEqual({ queued: true });
      expect(await database.db.$count(jobs, eq(jobs.status, 'failed'))).toBe(0);
    } finally {
      await single.close();
    }
  });

  it('queues one job for two retries of the same failed job at once', async () => {
    const { id: documentId } = await insertSyntheticDocument(database.db, { status: 'indexed' });
    const id = await failedJob('detect_links', { documentId });
    const outcomes = await Promise.allSettled([retryJob(context(), id), retryJob(context(), id)]);
    expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    const [rejected] = outcomes.filter(
      (outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected',
    );
    expect(rejected?.reason).toMatchObject({ code: 'job_not_found' });
    expect(await queuedBesides(id)).toHaveLength(1);
  });
});
