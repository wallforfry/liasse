import { documents, entities, jobs } from '@liasse/core/db';
import { syntheticPdf } from '@liasse/core/testing';
import {
  createLiasseClient,
  LiasseApiError,
  type LiasseClient,
  type TypeSuggestion,
} from '@liasse/sdk';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Listener, listen } from '../runtime/listen.ts';
import {
  createHttpHarness,
  type HttpHarness,
  TEST_MAX_FILE_SIZE,
  TEST_PUBLIC_URL,
} from './harness.test-helper.ts';

// The SDK against the real application, over a real socket and the global fetch.
describe('the TypeScript SDK', () => {
  let harness: HttpHarness;
  let listener: Listener;
  let client: LiasseClient;
  let baseUrl: string;
  let publicId: string;
  let privateId: string;

  beforeAll(async () => {
    harness = await createHttpHarness();
    listener = await listen({ fetch: harness.app.fetch, host: '127.0.0.1', port: 0 });
    baseUrl = `http://127.0.0.1:${String(listener.port)}`;
    client = createLiasseClient({ baseUrl, token: harness.token });
    publicId = await harness.addDocument(['Synthetic zircon invoice of the workshop'], {
      title: 'Public invoice',
    });
    privateId = await harness.addDocument(['Synthetic zircon payslip of the workshop'], {
      title: 'Private payslip',
      private: true,
    });
  });

  afterAll(async () => {
    await listener.close(0);
    await harness.dispose();
  });

  const refusal = async (call: Promise<unknown>): Promise<LiasseApiError> => {
    const error: unknown = await call.catch((caught: unknown) => caught);
    if (!(error instanceof LiasseApiError)) throw new Error('Expected a LiasseApiError');
    return error;
  };

  it('reads the health without a valid token, and refuses everything else', async () => {
    const stranger = createLiasseClient({ baseUrl, token: 'synthetic-wrong-token' });
    expect(await stranger.health()).toEqual({ status: 'ok' });
    const error = await refusal(stranger.listDocuments());
    expect(error).toMatchObject({ status: 401, code: 'unauthorized' });
    expect(error.requestId).not.toBe('');
  });

  it('uploads a file as a multipart form, and recognises the same bytes', async () => {
    const bytes = syntheticPdf('sdk upload');
    const file = new File([bytes], 'sdk-invoice.pdf', { type: 'application/pdf' });
    const first = await client.uploadDocument({ file, hint: 'a synthetic bill', private: true });
    expect(first).toEqual({ id: first.id, status: 'received', duplicate: false });
    const again = await client.uploadDocument({ file: new Blob([bytes]), filename: 'copy.pdf' });
    expect(again).toEqual({ id: first.id, status: 'received', duplicate: true });

    const document = await client.getDocument(first.id);
    expect(document).toMatchObject({
      original_name: 'sdk-invoice.pdf',
      hint: 'a synthetic bill',
      private: true,
    });
    expect(await client.listDocumentEvents(first.id)).toEqual({ events: [] });
    const downloaded = await client.downloadFile(first.id);
    expect(downloaded).toMatchObject({ type: 'application/pdf', filename: 'sdk-invoice.pdf' });
    expect(new Uint8Array(await downloaded.content.arrayBuffer())).toEqual(new Uint8Array(bytes));
  });

  it('carries the code and details of a refusal', async () => {
    const tooLarge = new Blob([new Uint8Array(TEST_MAX_FILE_SIZE + 1)]);
    expect(
      await refusal(client.uploadDocument({ file: tooLarge, filename: 'big.pdf' })),
    ).toMatchObject({
      status: 413,
      code: 'file_too_large',
      details: { max_file_size: TEST_MAX_FILE_SIZE },
    });
    expect(await refusal(client.getDocument('doc_unknown'))).toMatchObject({
      status: 404,
      code: 'document_not_found',
    });
    const invalid = await refusal(client.listDocuments({ limit: 0 }));
    expect(invalid).toMatchObject({ status: 400, code: 'invalid_request' });
    expect(invalid.details).toHaveProperty('issues');
    expect(await refusal(client.listChanges())).toMatchObject({
      status: 501,
      code: 'not_implemented',
    });
  });

  it('leaves private documents out of a list unless they are asked for', async () => {
    const idsOf = async (privacy?: 'include' | 'only') =>
      (await client.listDocuments(privacy === undefined ? {} : { private: privacy })).documents.map(
        ({ id }) => id,
      );
    expect(await idsOf()).toContain(publicId);
    expect(await idsOf()).not.toContain(privateId);
    expect(await idsOf('only')).toContain(privateId);
    expect(await idsOf('only')).not.toContain(publicId);
    expect(await idsOf('include')).toEqual(expect.arrayContaining([publicId, privateId]));
    expect(await client.getDocument(privateId)).toMatchObject({ id: privateId, private: true });
  });

  it('reads the parts of a document asked for', async () => {
    const document = await client.getDocument(publicId, { include: ['text', 'file_url'] });
    expect(document.text?.content).toBe('Synthetic zircon invoice of the workshop');
    expect(document.file_url?.startsWith(`${TEST_PUBLIC_URL}/documents/${publicId}/file?`)).toBe(
      true,
    );
    expect(document.fields).toBeUndefined();
  });

  it('searches, with private documents only when asked', async () => {
    const idsOf = async (includePrivate: boolean) =>
      (await client.search({ query: 'zircon', include_private: includePrivate })).results.map(
        ({ id }) => id,
      );
    expect(await idsOf(false)).toEqual([publicId]);
    expect((await idsOf(true)).toSorted()).toEqual([publicId, privateId].toSorted());
  });

  it('draws the graph, with private documents only when asked', async () => {
    const documentIdsOf = async (includePrivate: boolean) =>
      (await client.graph({ include_private: includePrivate })).nodes
        .filter(({ kind }) => kind === 'document')
        .map(({ id }) => id);
    expect(await documentIdsOf(false)).toContain(publicId);
    expect(await documentIdsOf(false)).not.toContain(privateId);
    expect(await documentIdsOf(true)).toEqual(expect.arrayContaining([publicId, privateId]));
  });

  it('refuses a graph limit out of its bounds', async () => {
    expect(await refusal(client.graph({ limit: 0 }))).toMatchObject({ status: 400 });
    expect(await refusal(client.graph({ limit: 1001 }))).toMatchObject({ status: 400 });
    expect((await client.graph({ limit: 1000 })).document_total).toBeGreaterThan(0);
  });

  it('runs a structured query and refuses a malformed one with its code', async () => {
    expect(
      await client.query({ select: ['private'], where: [['title', '=', 'Public invoice']] }),
    ).toMatchObject({
      rows: [{ id: publicId, title: 'Public invoice', private: false }],
      warnings: [],
    });
    expect(await refusal(client.query({ where: [['core.isuer', '=', 'x']] }))).toMatchObject({
      status: 400,
      code: 'invalid_query',
    });
  });

  it('describes the registry and lists entities', async () => {
    expect(await client.listTypes({ include_examples: true })).toEqual({ types: [] });
    await harness.database.db
      .insert(entities)
      .values({ kind: 'org', canonicalName: 'Atelier Zircon', aliases: [] });
    expect(await client.listEntities({ query: 'zirc', kind: 'org' })).toMatchObject({
      entities: [{ kind: 'org', canonical_name: 'Atelier Zircon', document_count: 0 }],
      total: 1,
    });
  });

  it('creates a type, and answers the refusal of the registry', async () => {
    expect(
      await client.createType({
        slug: 'workshop_invoice',
        description: 'Invoice of a workshop',
        fields: { hours: { type: 'number' } },
      }),
    ).toMatchObject({ slug: 'workshop_invoice', status: 'provisional', document_count: 0 });
    expect(
      await refusal(client.createType({ slug: 'workshop_invoice', description: 'Again' })),
    ).toMatchObject({ status: 400, code: 'name_taken' });
  });

  it('drafts a type with the feature of the runtime, and answers 501 without it', async () => {
    expect(await refusal(client.suggestType({ request: 'Invoices of a workshop' }))).toMatchObject({
      status: 501,
      code: 'not_implemented',
    });
    const draft: TypeSuggestion = {
      slug: 'workshop_invoice',
      description: 'Invoice of a workshop',
      parent_slug: null,
      fields: { hours: { type: 'number' } },
    };
    const requests: string[] = [];
    const drafting = await listen({
      fetch: harness.appWith({
        features: {
          suggestType: (request) => {
            requests.push(request);
            return Promise.resolve(draft);
          },
        },
      }).fetch,
      host: '127.0.0.1',
      port: 0,
    });
    try {
      const drafter = createLiasseClient({
        baseUrl: `http://127.0.0.1:${String(drafting.port)}`,
        token: harness.token,
      });
      expect(await drafter.suggestType({ request: 'Invoices of a workshop' })).toEqual(draft);
      expect(requests).toEqual(['Invoices of a workshop']);
      expect(await refusal(drafter.suggestType({ request: '' }))).toMatchObject({
        status: 400,
        code: 'invalid_request',
      });
    } finally {
      await drafting.close(0);
    }
  });

  it('serves the metrics and the OpenAPI document', async () => {
    expect(await client.metrics()).toContain('liasse_');
    expect((await client.openApi()).openapi).toMatch(/^3\./);
  });

  it('retries a failed document, and refuses one that did not fail', async () => {
    const { id } = await client.uploadDocument({
      file: new File([syntheticPdf('sdk retry')], 'retry.pdf'),
    });
    expect(await refusal(client.retryDocument(id))).toMatchObject({
      status: 400,
      code: 'document_not_failed',
    });
    await harness.database.db
      .update(documents)
      .set({ status: 'failed', error: 'model_provider_failed' })
      .where(eq(documents.id, id));
    await harness.database.db
      .update(jobs)
      .set({ status: 'failed' })
      .where(eq(jobs.kind, 'process_document'));
    expect(await client.retryDocument(id)).toMatchObject({ id, status: 'received', error: null });
  });

  it('reclassifies a settled document, and refuses one still on its way', async () => {
    const { id } = await client.uploadDocument({
      file: new File([syntheticPdf('sdk reclassify')], 'reclassify.pdf'),
    });
    expect(await refusal(client.reclassifyDocument(id))).toMatchObject({
      status: 400,
      code: 'document_not_settled',
    });
    await harness.database.db
      .update(documents)
      .set({ status: 'indexed' })
      .where(eq(documents.id, id));
    await harness.database.db
      .update(jobs)
      .set({ status: 'succeeded' })
      .where(eq(jobs.kind, 'process_document'));
    expect(await client.reclassifyDocument(id, { hint: 'a payslip' })).toMatchObject({
      id,
      status: 'indexed',
    });
    const [queued] = await harness.database.db
      .select()
      .from(jobs)
      .where(eq(jobs.kind, 'reclassify_document'));
    expect(queued?.payload).toEqual({ documentId: id, rejectedTypeId: null, newType: false });
    const [document] = await harness.database.db
      .select({ hint: documents.reclassificationHint })
      .from(documents)
      .where(eq(documents.id, id));
    expect(document).toEqual({ hint: 'a payslip' });
  });

  it('follows a document from its upload, and extracts the values of a settled one again', async () => {
    const { id } = await client.uploadDocument({
      file: new File([syntheticPdf('sdk reextract')], 'reextract.pdf'),
    });
    expect(await client.getDocumentStatus(id)).toMatchObject({
      id,
      status: 'received',
      analysis_pending: true,
      job: { kind: 'process_document', state: 'queued' },
    });
    expect(await refusal(client.reextractDocument(id))).toMatchObject({
      status: 400,
      code: 'document_not_settled',
    });
    await harness.database.db
      .update(documents)
      .set({ status: 'indexed' })
      .where(eq(documents.id, id));
    await harness.database.db
      .update(jobs)
      .set({ status: 'succeeded' })
      .where(eq(jobs.kind, 'process_document'));
    expect(await client.reextractDocument(id)).toMatchObject({
      id,
      status: 'indexed',
      analysis_pending: true,
    });
    expect(await client.getDocumentStatus(id)).toMatchObject({
      job: { kind: 'reextract_document', state: 'queued' },
    });
  });

  it('lists the jobs, cancels a queued processing, and retries or dismisses failed jobs', async () => {
    const { id } = await client.uploadDocument({
      file: new File([syntheticPdf('sdk jobs')], 'jobs.pdf'),
    });
    const { jobs: queued } = await client.listJobs({ status: 'queued', kind: 'process_document' });
    const processing = queued.find(({ document_id: documentId }) => documentId === id);
    expect(processing).toMatchObject({
      status: 'queued',
      cancellable: true,
      cancel_fails_document: true,
      retryable: false,
    });
    await client.cancelJob(processing?.id ?? '');
    expect(await client.getDocument(id)).toMatchObject({
      status: 'failed',
      error: 'processing_cancelled',
    });
    expect(await refusal(client.cancelJob(processing?.id ?? ''))).toMatchObject({
      status: 404,
      code: 'job_not_found',
    });

    const failedProcessing = async () => {
      const [row] = await harness.database.db
        .insert(jobs)
        .values({ kind: 'process_document', payload: { documentId: id }, status: 'failed' })
        .returning({ id: jobs.id });
      return row?.id ?? '';
    };
    const failed = await failedProcessing();
    expect((await client.listJobs({ status: 'failed' })).jobs).toContainEqual(
      expect.objectContaining({ id: failed, retryable: true, cancellable: false }),
    );
    expect(await client.retryJob(failed)).toEqual({ queued: true });
    expect(await client.getDocument(id)).toMatchObject({ status: 'received', error: null });

    const stale = await failedProcessing();
    expect(await refusal(client.retryJob(stale))).toMatchObject({
      status: 400,
      code: 'job_not_retryable',
    });
    await client.dismissJob(stale);
    expect(await refusal(client.dismissJob(stale))).toMatchObject({
      status: 404,
      code: 'job_not_found',
    });
  });

  it('refuses a job action that its status or its kind does not allow', async () => {
    const addJob = async (job: typeof jobs.$inferInsert) => {
      const [row] = await harness.database.db.insert(jobs).values(job).returning({ id: jobs.id });
      return row?.id ?? '';
    };
    const queued = await addJob({ kind: 'detect_links', payload: {} });
    const failed = await addJob({ kind: 'detect_links', payload: {}, status: 'failed' });
    const sourceRun = await addJob({ kind: 'source_poll', payload: { sourceId: 'src_synthetic' } });
    const unknown = 'job_01JC0000000000000000000000';
    const refusals = await Promise.all([
      refusal(client.retryJob(queued)),
      refusal(client.dismissJob(queued)),
      refusal(client.cancelJob(failed)),
      refusal(client.cancelJob(sourceRun)),
      refusal(client.retryJob(unknown)),
      refusal(client.cancelJob(unknown)),
    ]);
    expect(refusals.map(({ status, code }) => ({ status, code }))).toEqual([
      { status: 400, code: 'job_not_failed' },
      { status: 400, code: 'job_not_failed' },
      { status: 400, code: 'job_not_cancellable' },
      { status: 400, code: 'job_not_cancellable' },
      { status: 404, code: 'job_not_found' },
      { status: 404, code: 'job_not_found' },
    ]);
    expect((await client.listJobs({ kind: 'detect_links' })).jobs.map(({ id }) => id)).toEqual(
      expect.arrayContaining([queued, failed]),
    );
    await harness.database.db.delete(jobs).where(inArray(jobs.id, [queued, failed, sourceRun]));
  });

  it('deletes a document, after which it is not found', async () => {
    const { id } = await client.uploadDocument({
      file: new File([syntheticPdf('sdk deletion')], 'gone.pdf'),
    });
    await client.deleteDocument(id);
    expect(await refusal(client.deleteDocument(id))).toMatchObject({
      status: 404,
      code: 'document_not_found',
    });
  });
});
