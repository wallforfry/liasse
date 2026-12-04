import { MAX_LISTED_JOBS } from '@liasse/contract/domain';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { documentEvents } from '../db/schema/document-events.ts';
import { documents } from '../db/schema/documents.ts';
import { jobs } from '../db/schema/jobs.ts';
import { createGate, waitUntil } from '../testing/async.ts';
import { insertSyntheticDocument } from '../testing/fixtures.ts';
import { backendPid, holdsBack } from '../testing/lock-waits.ts';
import { createTestDatabase, type TestDatabase } from '../testing/test-database.ts';
import { ApiError } from './errors.ts';
import { cancelJob, dismissJob, listJobs } from './jobs.ts';

const refusalOf = async (work: Promise<unknown>): Promise<ApiError> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected an ApiError');
};

const UNKNOWN_JOB = 'job_01JC0000000000000000000000';

describe('the job queue of the operator', () => {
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

  type NewJob = typeof jobs.$inferInsert;

  const addJob = async (job: NewJob): Promise<string> => {
    const [row] = await database.db.insert(jobs).values(job).returning({ id: jobs.id });
    if (row === undefined) throw new Error('The job was not inserted');
    return row.id;
  };

  const jobRow = async (id: string) => {
    const [row] = await database.db.select().from(jobs).where(eq(jobs.id, id));
    return row;
  };

  const documentRow = async (id: string) => {
    const [row] = await database.db
      .select({ status: documents.status, error: documents.error })
      .from(documents)
      .where(eq(documents.id, id));
    return row;
  };

  describe('listJobs', () => {
    it('lists the queued, running and failed jobs, the newest first, never one that succeeded', async () => {
      const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 8, minute));
      const { id: documentId } = await insertSyntheticDocument(database.db, {
        status: 'received',
      });
      const queued = await addJob({
        kind: 'process_document',
        payload: { documentId },
        createdAt: at(1),
      });
      const running = await addJob({
        kind: 'source_poll',
        payload: { sourceId: 'src_synthetic' },
        status: 'running',
        attempts: 1,
        createdAt: at(2),
      });
      const failed = await addJob({
        kind: 'reindex_document',
        payload: { documentId },
        status: 'failed',
        attempts: 3,
        lastError: 'Synthetic failure',
        createdAt: at(3),
        runAfter: at(4),
      });
      await addJob({ kind: 'detect_links', payload: { documentId }, status: 'succeeded' });

      const listed = await listJobs(database, {});
      expect(listed).toEqual({
        jobs: [
          {
            id: failed,
            kind: 'reindex_document',
            status: 'failed',
            attempts: 3,
            max_attempts: 3,
            run_after: at(4).toISOString(),
            created_at: at(3).toISOString(),
            last_error: 'Synthetic failure',
            document_id: documentId,
            source_id: null,
            cancellable: false,
            cancel_fails_document: false,
            retryable: true,
          },
          expect.objectContaining({
            id: running,
            status: 'running',
            source_id: 'src_synthetic',
            document_id: null,
            cancellable: false,
            retryable: false,
          }),
          expect.objectContaining({
            id: queued,
            status: 'queued',
            document_id: documentId,
            cancellable: true,
            cancel_fails_document: true,
            retryable: false,
          }),
        ],
        truncated: false,
      });
      expect((await listJobs(database, { status: 'failed' })).jobs.map(({ id }) => id)).toEqual([
        failed,
      ]);
      expect(
        (await listJobs(database, { kind: 'process_document' })).jobs.map(({ id }) => id),
      ).toEqual([queued]);
    });

    it('marks a queued source run, a queued nightly run and a failed job of an unknown kind as kept', async () => {
      await addJob({ kind: 'source_poll', payload: { sourceId: 'src_synthetic' } });
      await addJob({ kind: 'consolidate', payload: { trigger: 'nightly' } });
      await addJob({ kind: 'consolidate', payload: { trigger: 'batch' } });
      await addJob({ kind: 'synthetic_unknown', payload: {}, status: 'failed' });
      const flags = (await listJobs(database, {})).jobs.map(
        ({ kind, cancellable, cancel_fails_document: failsDocument, retryable }) => ({
          kind,
          cancellable,
          failsDocument,
          retryable,
        }),
      );
      expect(flags).toEqual(
        expect.arrayContaining([
          { kind: 'source_poll', cancellable: false, failsDocument: false, retryable: false },
          { kind: 'consolidate', cancellable: false, failsDocument: false, retryable: false },
          { kind: 'consolidate', cancellable: true, failsDocument: false, retryable: false },
          { kind: 'synthetic_unknown', cancellable: false, failsDocument: false, retryable: false },
        ]),
      );
    });

    it(`lists at most ${String(MAX_LISTED_JOBS)} jobs and says that more match`, async () => {
      await database.db.insert(jobs).values(
        Array.from({ length: MAX_LISTED_JOBS + 1 }, () => ({
          kind: 'detect_links',
          payload: { documentId: 'doc_synthetic' },
        })),
      );
      const listed = await listJobs(database, { status: 'queued' });
      expect(listed.jobs).toHaveLength(MAX_LISTED_JOBS);
      expect(listed.truncated).toBe(true);
    });

    it('reads no succeeded job, even when more of them are newer than the listed ones', async () => {
      const earlier = new Date(Date.UTC(2026, 10, 1, 8));
      const failed = await addJob({
        kind: 'detect_links',
        payload: {},
        status: 'failed',
        createdAt: earlier,
      });
      const queued = await addJob({ kind: 'detect_links', payload: {}, createdAt: earlier });
      await database.db.insert(jobs).values(
        Array.from({ length: MAX_LISTED_JOBS + 1 }, () => ({
          kind: 'detect_links',
          payload: {},
          status: 'succeeded' as const,
        })),
      );
      const listed = await listJobs(database, {});
      expect(listed.jobs.map(({ id }) => id).toSorted()).toEqual([failed, queued].toSorted());
      expect(listed.truncated).toBe(false);
      expect((await listJobs(database, { kind: 'detect_links' })).jobs).toHaveLength(2);
    });
  });

  describe('cancelJob', () => {
    it('removes a queued processing and fails its document with the code of a cancellation', async () => {
      const { id: documentId } = await insertSyntheticDocument(database.db, {
        status: 'received',
      });
      const id = await addJob({ kind: 'process_document', payload: { documentId } });
      await cancelJob(database, id);
      expect(await jobRow(id)).toBeUndefined();
      expect(await documentRow(documentId)).toEqual({
        status: 'failed',
        error: 'processing_cancelled',
      });
      const events = await database.db
        .select({ stage: documentEvents.stage, errorCode: documentEvents.errorCode })
        .from(documentEvents)
        .where(eq(documentEvents.documentId, documentId));
      expect(events).toEqual([{ stage: 'text', errorCode: 'processing_cancelled' }]);
    });

    it('leaves the document on its way while another processing of it is queued', async () => {
      const { id: documentId } = await insertSyntheticDocument(database.db, {
        status: 'received',
      });
      const id = await addJob({ kind: 'process_document', payload: { documentId } });
      await addJob({ kind: 'process_document', payload: { documentId } });
      await cancelJob(database, id);
      expect(await documentRow(documentId)).toEqual({ status: 'received', error: null });
    });

    it('removes a queued job of another kind and leaves its document as it is', async () => {
      const { id: documentId } = await insertSyntheticDocument(database.db, { status: 'indexed' });
      const id = await addJob({ kind: 'reextract_document', payload: { documentId } });
      await cancelJob(database, id);
      expect(await jobRow(id)).toBeUndefined();
      expect(await documentRow(documentId)).toEqual({ status: 'indexed', error: null });
    });

    it('refuses a running job, a source run and the nightly consolidation, and keeps them', async () => {
      const kept = [
        await addJob({
          kind: 'reindex_document',
          payload: { documentId: 'doc_x' },
          status: 'running',
        }),
        await addJob({ kind: 'source_poll', payload: { sourceId: 'src_synthetic' } }),
        await addJob({ kind: 'consolidate', payload: { trigger: 'nightly' } }),
      ];
      const refusals = await Promise.all(kept.map((id) => refusalOf(cancelJob(database, id))));
      expect(refusals.map(({ code }) => code)).toEqual(kept.map(() => 'job_not_cancellable'));
      expect(refusals[1]?.message).toContain('disable the source');
      expect(await Promise.all(kept.map(jobRow))).not.toContain(undefined);
    });

    it('answers job_not_found for an unknown job', async () => {
      expect(await refusalOf(cancelJob(database, UNKNOWN_JOB))).toMatchObject({
        kind: 'not_found',
        code: 'job_not_found',
      });
    });

    // A worker claims a queued job with SKIP LOCKED; a cancellation that waits behind a
    // claim in progress finds the job running once it commits.
    it('refuses a job a worker claimed while the cancellation waited', async () => {
      const { id: documentId } = await insertSyntheticDocument(database.db, {
        status: 'received',
      });
      const id = await addJob({ kind: 'process_document', payload: { documentId } });
      const claimed = createGate<number>();
      const commit = createGate();
      const claim = database.db.transaction(async (tx) => {
        await tx.update(jobs).set({ status: 'running', attempts: 1 }).where(eq(jobs.id, id));
        claimed.open(await backendPid(tx));
        await commit.opened;
      });
      const holder = await claimed.opened;
      const cancellation = refusalOf(cancelJob(database, id));
      await waitUntil(() => holdsBack(database.db, holder));
      commit.open();
      await claim;
      expect(await cancellation).toMatchObject({ code: 'job_not_cancellable' });
      expect(await jobRow(id)).toMatchObject({ status: 'running' });
      expect(await documentRow(documentId)).toEqual({ status: 'received', error: null });
    });

    // A deletion of the document holds its row, then deletes its queued processing: the
    // cancellation waits for the document before it touches the job, so neither waits for
    // the other in a cycle.
    it('waits for a deletion that holds the document, then finds the job gone', async () => {
      const { id: documentId } = await insertSyntheticDocument(database.db, {
        status: 'received',
      });
      const id = await addJob({ kind: 'process_document', payload: { documentId } });
      const held = createGate<number>();
      const proceed = createGate();
      const deletion = database.db.transaction(async (tx) => {
        await tx
          .select({ id: documents.id })
          .from(documents)
          .where(eq(documents.id, documentId))
          .for('update');
        held.open(await backendPid(tx));
        await proceed.opened;
        await tx.delete(jobs).where(eq(jobs.id, id));
      });
      const holder = await held.opened;
      const cancellation = refusalOf(cancelJob(database, id));
      await waitUntil(() => holdsBack(database.db, holder));
      proceed.open();
      await deletion;
      expect(await cancellation).toMatchObject({ code: 'job_not_found' });
    });
  });

  describe('dismissJob', () => {
    it('removes a failed job, and refuses one that did not fail', async () => {
      const failed = await addJob({ kind: 'detect_links', payload: {}, status: 'failed' });
      const queued = await addJob({ kind: 'detect_links', payload: {} });
      await dismissJob(database, failed);
      expect(await jobRow(failed)).toBeUndefined();
      expect(await refusalOf(dismissJob(database, queued))).toMatchObject({
        kind: 'invalid',
        code: 'job_not_failed',
      });
      expect(await jobRow(queued)).toBeDefined();
      expect(await refusalOf(dismissJob(database, failed))).toMatchObject({
        code: 'job_not_found',
      });
    });
  });
});
