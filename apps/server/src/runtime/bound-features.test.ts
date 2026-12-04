import {
  changeDecisionResultSchema,
  changeListSchema,
  consolidationRunListSchema,
} from '@liasse/contract';
import { documents, jobs, typeChanges } from '@liasse/core/db';
import { waitUntil } from '@liasse/core/testing';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LETTER, NEW_CONTRACT, OLD_CONTRACT } from '../synthetic-documents.fixture.ts';
import type { Runtime } from './create-runtime.ts';
import { useRuntimeHarness, withoutHandlers } from './runtime.test-helper.ts';

const SETTLED: readonly string[] = ['indexed', 'needs_review'];

const datesSchema = z.object({
  dates: z.array(z.object({ date: z.string(), kind: z.string(), document: z.object({}) })),
});

const toolResponse = z.object({
  result: z.object({
    isError: z.boolean().optional(),
    content: z.tuple([z.object({ type: z.literal('text'), text: z.string() })]),
  }),
});

describe('the features the runtime binds', () => {
  const harness = useRuntimeHarness();
  const { start, call, upload, documentOf, jobsOf } = harness;

  const correct = (runtime: Runtime, id: string, correction: Readonly<Record<string, unknown>>) =>
    call(runtime, `/documents/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(correction),
    });

  // One stateless JSON-RPC call of a tool; its answer is the JSON of its one text content.
  const callTool = async (
    runtime: Runtime,
    name: string,
    args: Readonly<Record<string, unknown>>,
  ): Promise<unknown> => {
    const response = await call(runtime, '/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const { result } = toolResponse.parse(await response.json());
    expect(result.isError).toBeUndefined();
    const body: unknown = JSON.parse(result.content[0].text);
    return body;
  };

  const linksDetected = async (id: string): Promise<boolean> =>
    (await jobsOf('detect_links', id)).some(({ status }) => status === 'succeeded');

  const datesOf = async (runtime: Runtime, query: string) =>
    datesSchema
      .parse(await (await call(runtime, `/upcoming?from=2027-01-01&to=2027-12-31${query}`)).json())
      .dates.map(({ date, kind }) => `${date} ${kind}`);

  it('takes an uploaded document to indexed, with its knowledge, and answers about it', async () => {
    const runtime = await start();
    const id = await upload(runtime, LETTER.lines, 'letter.pdf');
    await waitUntil(async () => (await documentOf(id))?.status === 'indexed');

    const subjects = await call(runtime, '/subjects?kind=contract');
    expect(subjects.status).toBe(200);
    expect(await subjects.json()).toMatchObject({
      subjects: [{ kind: 'contract', name: 'Home insurance contract', document_count: 1 }],
      truncated: false,
    });
    expect(await datesOf(runtime, '')).toEqual(['2027-03-15 due']);

    const corrected = await correct(runtime, id, { private: true });
    expect(corrected.status).toBe(200);
    expect(await corrected.json()).toMatchObject({ id, private: true, status: 'indexed' });
    expect(await documentOf(id)).toEqual({ status: 'indexed', private: true });
    expect(await datesOf(runtime, '')).toEqual([]);
    expect(await datesOf(runtime, '&include_private=true')).toEqual(['2027-03-15 due']);
  });

  it('answers the knowledge tools of MCP from what the pipeline stored', async () => {
    const runtime = await start();
    const id = await upload(runtime, LETTER.lines, 'letter.pdf');
    await waitUntil(async () => (await documentOf(id))?.status === 'indexed');

    const subject = z
      .object({ found: z.literal(true), subject: z.object({ id: z.string() }) })
      .parse(await callTool(runtime, 'get_subject', { query: 'Home insurance contract' }));
    expect(await callTool(runtime, 'timeline', { subject: subject.subject.id })).toMatchObject({
      items: [{ kind: 'document', document: { id } }],
    });
    expect(await callTool(runtime, 'recall', { query: 'next review' })).toMatchObject({
      facts: [{ text: 'The next review is due on 15/03/2027.', document_id: id }],
    });
  });

  it('answers `get_document` and `upcoming` with the key dates `update_document` set', async () => {
    const runtime = await start();
    const id = await upload(runtime, LETTER.lines, 'letter.pdf');
    await waitUntil(async () => (await documentOf(id))?.status === 'indexed');
    const keyDates = [
      { kind: 'event', date: '2027-05-04', label: 'Situation date' },
      { kind: 'expiry', date: '2027-06-30', label: 'End of cover' },
    ];
    await callTool(runtime, 'update_document', { id, core: { key_dates: keyDates } });

    const document = z
      .object({ core: z.object({ key_dates: z.array(z.unknown()) }) })
      .parse(await callTool(runtime, 'get_document', { id }));
    expect(document.core.key_dates).toEqual(keyDates);
    const answered = z
      .object({
        dates: z.array(z.object({ kind: z.string(), date: z.string(), label: z.string() })),
      })
      .parse(await callTool(runtime, 'upcoming', { from: '2027-01-01', to: '2027-12-31' }));
    expect(answered.dates.map(({ kind, date, label }) => ({ kind, date, label }))).toEqual(
      keyDates,
    );
  });

  it('keeps private documents out of the knowledge tools unless include_private is true', async () => {
    const runtime = await start();
    const letter = await upload(runtime, LETTER.lines, 'letter.pdf');
    const contract = await upload(runtime, OLD_CONTRACT.lines, 'contract.pdf');
    await waitUntil(async () => (await linksDetected(letter)) && (await linksDetected(contract)));
    for (const id of [letter, contract]) {
      expect((await correct(runtime, id, { private: true })).status).toBe(200);
    }

    const tool = (name: string, args: Readonly<Record<string, unknown>>) =>
      callTool(runtime, name, args);
    const both = async (name: string, args: Readonly<Record<string, unknown>>) => ({
      hidden: await tool(name, args),
      shown: await tool(name, { ...args, include_private: true }),
    });

    const byQuery = await both('get_subject', { query: 'Home insurance contract' });
    expect(byQuery.hidden).toMatchObject({ found: false });
    const { id: subjectId } = z
      .object({ subject: z.object({ id: z.string() }) })
      .parse(byQuery.shown).subject;
    const byId = await both('get_subject', { id: subjectId });
    expect([byId.hidden, byId.shown]).toMatchObject([{ found: false }, { found: true }]);

    const ofSubject = await both('timeline', { subject: subjectId });
    expect(ofSubject.hidden).toMatchObject({ items: [] });
    const shownItems = z
      .object({ items: z.array(z.object({ document: z.object({ id: z.string() }).optional() })) })
      .parse(ofSubject.shown).items;
    expect(shownItems.map(({ document }) => document?.id)).toContain(letter);

    const { entities } = z
      .object({ entities: z.tuple([z.object({ id: z.string() })]) })
      .parse(await tool('list_entities', { query: 'Synthetic Insurance', include_private: true }));
    const ofEntity = await both('timeline', { entity: entities[0].id });
    expect(ofEntity.hidden).toMatchObject({ items: [] });
    expect(ofEntity.shown).toMatchObject({
      items: [{ kind: 'document', document: { id: contract } }],
    });

    const dates = await both('upcoming', { from: '2027-01-01', to: '2027-12-31' });
    expect(dates.hidden).toMatchObject({ dates: [] });
    const shownDates = z
      .object({ dates: z.array(z.object({ document: z.object({ id: z.string() }) })) })
      .parse(dates.shown).dates;
    expect(shownDates.map(({ document }) => document.id).toSorted()).toEqual(
      [letter, contract].toSorted(),
    );

    const facts = await both('recall', { query: 'next review' });
    expect(facts.hidden).toEqual({ facts: [] });
    expect(facts.shown).toMatchObject({ facts: [{ document_id: letter }] });
  });

  it('detects links once a document is indexed: a superseded contract has no date to come', async () => {
    const runtime = await start();
    const old = await upload(runtime, OLD_CONTRACT.lines, 'old.pdf');
    await waitUntil(() => linksDetected(old));
    expect(await datesOf(runtime, '')).toEqual(['2027-01-25 renewal']);

    const replacement = await upload(runtime, NEW_CONTRACT.lines, 'new.pdf');
    await waitUntil(() => linksDetected(replacement));
    expect(SETTLED).toContain((await documentOf(replacement))?.status);
    expect(await datesOf(runtime, '')).toEqual(['2027-06-20 renewal']);
    expect(await datesOf(runtime, '&current_only=false')).toEqual([
      '2027-01-25 renewal',
      '2027-06-20 renewal',
    ]);
  });

  it('lists and decides consolidation changes, and keeps a nightly run queued', async () => {
    const runtime = await start();
    const nightly = await harness
      .database()
      .db.select({ payload: jobs.payload, status: jobs.status })
      .from(jobs)
      .where(eq(jobs.kind, 'consolidate'));
    expect(nightly).toEqual([{ payload: { trigger: 'nightly' }, status: 'queued' }]);

    const id = await upload(runtime, LETTER.lines, 'letter.pdf');
    await waitUntil(async () => (await documentOf(id))?.status === 'indexed');
    const [document] = await harness
      .database()
      .db.select({ typeId: documents.typeId })
      .from(documents)
      .where(eq(documents.id, id));
    const [change] = await harness
      .database()
      .db.insert(typeChanges)
      .values({
        kind: 'stabilize',
        payload: { type_id: document?.typeId ?? '' },
        rationale: 'Synthetic rationale.',
      })
      .returning({ id: typeChanges.id });

    const listed = await call(runtime, '/changes?kind=stabilize');
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({
      changes: [{ id: change?.id, kind: 'stabilize', status: 'pending' }],
      truncated: false,
    });
    const decide = () =>
      call(runtime, `/changes/${change?.id ?? ''}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: 'apply', note: 'Looks right.' }),
      });
    const applied = await decide();
    expect(applied.status).toBe(200);
    expect(await applied.json()).toMatchObject({
      change: { status: 'applied', note: 'Looks right.' },
      documents_to_reextract: 0,
    });
    const again = await decide();
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ error: { code: 'change_already_decided' } });
    expect(await (await call(runtime, '/changes')).json()).toEqual({
      changes: [],
      truncated: false,
    });
  });

  it('runs consolidation when a person asks for it', async () => {
    const runtime = await start();
    const manualRuns = () =>
      harness
        .database()
        .db.select({ status: jobs.status })
        .from(jobs)
        .where(and(eq(jobs.kind, 'consolidate'), sql`${jobs.payload} ->> 'trigger' = 'manual'`));
    const ask = async () => {
      const response = await call(runtime, '/consolidation/runs', { method: 'POST' });
      expect(response.status).toBe(202);
      return response.json();
    };
    expect(await ask()).toEqual({ queued: true });
    await waitUntil(async () => (await manualRuns()).every(({ status }) => status === 'succeeded'));
    expect(await ask()).toEqual({ queued: true });
    await waitUntil(async () => (await manualRuns()).every(({ status }) => status === 'succeeded'));
    expect(await manualRuns()).toEqual([{ status: 'succeeded' }, { status: 'succeeded' }]);
    const listed = await call(runtime, '/consolidation/runs');
    expect(listed.status).toBe(200);
    const { runs } = consolidationRunListSchema.parse(await listed.json());
    expect(runs.filter(({ trigger }) => trigger === 'manual')).toMatchObject([
      { status: 'succeeded', last_error: null },
      { status: 'succeeded', last_error: null },
    ]);
  });

  it('lists and decides consolidation changes over MCP, as the routes answer', async () => {
    const runtime = await start();
    const id = await upload(runtime, LETTER.lines, 'letter.pdf');
    await waitUntil(async () => (await documentOf(id))?.status === 'indexed');
    const [document] = await harness
      .database()
      .db.select({ typeId: documents.typeId })
      .from(documents)
      .where(eq(documents.id, id));
    const [change] = await harness
      .database()
      .db.insert(typeChanges)
      .values({
        kind: 'stabilize',
        payload: { type_id: document?.typeId ?? '' },
        rationale: 'Synthetic rationale.',
      })
      .returning({ id: typeChanges.id });
    const changeId = change?.id ?? '';

    const listed = changeListSchema.parse(
      await callTool(runtime, 'list_pending_changes', { kind: 'stabilize' }),
    );
    expect(listed.changes.map(({ id: listedId, status }) => [listedId, status])).toEqual([
      [changeId, 'pending'],
    ]);
    const decided = changeDecisionResultSchema.parse(
      await callTool(runtime, 'apply_change', { id: changeId, decision: 'apply' }),
    );
    expect(decided).toMatchObject({ change: { status: 'applied' }, documents_to_reextract: 0 });
    expect(await callTool(runtime, 'list_pending_changes', {})).toEqual({
      changes: [],
      truncated: false,
    });
  });

  it('fails at startup a document on its way that no job will process', async () => {
    const first = await start({}, { bind: withoutHandlers('process_document') });
    const id = await upload(first, LETTER.lines, 'abandoned.pdf');
    await first.stop();
    await harness.database().db.delete(jobs);

    await start({}, { bind: withoutHandlers('process_document') });
    expect(await documentOf(id)).toEqual({ status: 'failed', private: false });
  });

  it('queues a Hindsight sync once a document is indexed, and with a flip of its private flag', async () => {
    // Without these handlers the syncs stay queued to be counted, and only the
    // correction itself can queue one after the indexing.
    const runtime = await start(
      {},
      { bind: withoutHandlers('hindsight_sync', 'reindex_document') },
      { hindsight: { url: 'http://127.0.0.1:9' } },
    );
    const id = await upload(runtime, LETTER.lines, 'followed.pdf');
    const syncs = async () => (await jobsOf('hindsight_sync', id)).length;
    await waitUntil(async () => (await syncs()) === 1);
    expect(await documentOf(id)).toEqual({ status: 'indexed', private: false });

    expect((await correct(runtime, id, { private: true })).status).toBe(200);
    expect(await syncs()).toBe(2);
    expect((await correct(runtime, id, { private: true })).status).toBe(200);
    expect(await syncs()).toBe(2);
  });

  it('retries a failed Hindsight sync through the integration, and refuses it without one', async () => {
    const failedSync = async () => {
      const [row] = await harness
        .database()
        .db.insert(jobs)
        .values({
          kind: 'hindsight_sync',
          payload: { documentId: 'doc_synthetic' },
          status: 'failed',
        })
        .returning({ id: jobs.id });
      return row?.id ?? '';
    };
    const retry = (runtime: Runtime, id: string) =>
      call(runtime, `/jobs/${id}/retry`, { method: 'POST' });

    const without = await start();
    const refused = await retry(without, await failedSync());
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: 'job_not_retryable' } });
    await without.stop();

    const runtime = await start(
      {},
      { bind: withoutHandlers('hindsight_sync') },
      { hindsight: { url: 'http://127.0.0.1:9' } },
    );
    const failed = await failedSync();
    expect((await retry(runtime, failed)).status).toBe(202);
    // The refused one stays failed; the retried one is replaced by a queued sync.
    const statuses = (await jobsOf('hindsight_sync', 'doc_synthetic')).map(({ status }) => status);
    expect(statuses.toSorted()).toEqual(['failed', 'queued']);
  });
});
