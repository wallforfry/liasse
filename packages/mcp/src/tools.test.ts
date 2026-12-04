import {
  DEFAULT_TIMELINE_LIMIT,
  MAX_QUERY_ENTITY_NAME_LENGTH,
  MAX_QUERY_ENTITY_NAMES,
} from '@liasse/contract/domain';
import { jobs } from '@liasse/core/db';
import { recordDocumentEvent } from '@liasse/core/processing-log';
import { syntheticPdf } from '@liasse/core/testing';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { callTool, createMcpHarness, type McpHarness } from './harness.test-helper.ts';

const TOOLS = [
  'apply_change',
  'create_type',
  'delete_document',
  'describe_types',
  'get_document',
  'get_status',
  'get_subject',
  'ingest',
  'list_consolidation_runs',
  'list_document_events',
  'list_documents',
  'list_entities',
  'list_pending_changes',
  'list_subjects',
  'query',
  'recall',
  'reclassify_document',
  'reclassify_flagged_documents',
  'reextract_document',
  'request_consolidation_run',
  'retry_document',
  'search',
  'suggest_type',
  'timeline',
  'upcoming',
  'update_document',
];

// The tools whose answer is read from documents.
const UNTRUSTED_TOOLS = TOOLS.filter(
  (name) =>
    ![
      'apply_change',
      'create_type',
      'delete_document',
      'get_status',
      'ingest',
      'list_consolidation_runs',
      'list_document_events',
      'reclassify_document',
      'reclassify_flagged_documents',
      'reextract_document',
      'request_consolidation_run',
      'retry_document',
    ].includes(name),
);

const hits = z.object({ results: z.array(z.object({ id: z.string() })) });
const rows = z.object({ rows: z.array(z.object({ id: z.string() })) });
const failure = z.object({
  error: z.looseObject({ code: z.string(), message: z.string() }),
});

describe('the tools', () => {
  let harness: McpHarness;
  let client: Client;
  let publicId: string;
  let privateId: string;

  beforeAll(async () => {
    harness = await createMcpHarness();
    client = await harness.connect();
    publicId = await harness.addDocument(['Synthetic zircon invoice of the workshop'], {
      title: 'Public invoice',
    });
    privateId = await harness.addDocument(['Synthetic zircon payslip of the workshop'], {
      title: 'Private payslip',
      private: true,
    });
  });

  afterAll(async () => {
    await harness.dispose();
  });

  const failureOf = async (name: string, args: Readonly<Record<string, unknown>>) => {
    const { isError, body } = await callTool(client, name, args);
    expect(isError).toBe(true);
    return failure.parse(body).error;
  };

  it('lists the tools, flagging document content as untrusted', async () => {
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).toSorted()).toEqual(TOOLS);
    const flagged = tools
      .filter(({ description }) => description?.includes('untrusted data') === true)
      .map(({ name }) => name);
    expect(flagged.toSorted()).toEqual(UNTRUSTED_TOOLS);
  });

  // The notes the verdicts on the query DSL (#29) asked agents to be told, in their own words.
  it('tells agents what query discloses and how it compares and returns values', async () => {
    const { tools } = await client.listTools();
    const description = tools.find(({ name }) => name === 'query')?.description ?? '';
    const notes = [
      'Even when they are left out, a name compared with an entity reveals whether an ' +
        'entity bears that name when only private documents refer to it, though no ' +
        'document, count or amount of theirs is returned.',
      `A name is compared with the canonical name and the first ${String(MAX_QUERY_ENTITY_NAMES - 1)} ` +
        `aliases of each entity, each cut to its first ${String(MAX_QUERY_ENTITY_NAME_LENGTH)} characters.`,
      'aggregate values and numeric group keys are a JSON number or an exact decimal string.',
      'Rows, snippets and the data fields of errors carry document text.',
    ];
    expect(notes.filter((note) => !description.includes(note))).toEqual([]);
  });

  it('says the entity and type lists keep names known only from private documents', async () => {
    const { tools } = await client.listTools();
    const descriptionOf = (name: string) =>
      tools.find((tool) => tool.name === name)?.description ?? '';
    expect(descriptionOf('list_entities')).toContain(
      'an entity known only from private documents is still listed, with its names and a ' +
        'count of 0.',
    );
    expect(descriptionOf('describe_types')).toContain(
      'a type known only from private documents is still listed, with a count of 0.',
    );
  });

  // An agent took the registry proposals for the review queue of documents.
  it('tells the review queue of documents from the proposals for the type registry', async () => {
    const { tools } = await client.listTools();
    const descriptionOf = (name: string) =>
      tools.find((tool) => tool.name === name)?.description ?? '';
    const naming = (tool: string) =>
      [
        'list_pending_changes',
        'apply_change',
        'update_document',
        'reclassify_document',
        'reclassify_flagged_documents',
      ]
        .filter((name) => !descriptionOf(name).includes(tool))
        .toSorted();
    expect(naming('`list_documents` with `status: needs_review`')).toEqual([]);
    expect(descriptionOf('list_documents')).toContain('`list_pending_changes`');
    expect(descriptionOf('list_pending_changes')).toContain('It lists no document');
    expect(descriptionOf('list_pending_changes')).not.toMatch(/split|rename/);
    expect(descriptionOf('apply_change')).toContain('It reviews no document');
  });

  it('splits retrying, re-extracting and reclassifying in their descriptions', async () => {
    const { tools } = await client.listTools();
    const descriptionOf = (name: string) =>
      tools.find((tool) => tool.name === name)?.description ?? '';
    expect(descriptionOf('retry_document')).toContain('`reextract_document`');
    expect(descriptionOf('retry_document')).toContain('`reclassify_document`');
    expect(descriptionOf('reclassify_document')).toContain('`reextract_document`');
    expect(descriptionOf('reextract_document')).toContain('`retry_document`');
    expect(descriptionOf('ingest')).toContain('set it to true for every sensitive piece');
  });

  it('flags the tools that change nothing, and those that destroy', async () => {
    const { tools } = await client.listTools();
    const named = (hint: 'readOnlyHint' | 'destructiveHint') =>
      tools
        .filter(({ annotations }) => annotations?.[hint] === true)
        .map(({ name }) => name)
        .toSorted();
    expect(named('destructiveHint')).toEqual(['apply_change', 'delete_document']);
    expect(named('readOnlyHint')).toEqual(
      TOOLS.filter(
        (name) =>
          ![
            'apply_change',
            'create_type',
            'delete_document',
            'ingest',
            'reclassify_document',
            'reclassify_flagged_documents',
            'reextract_document',
            'request_consolidation_run',
            'retry_document',
            'update_document',
          ].includes(name),
      ),
    );
  });

  it('shows the DSL as the input schema of query, and strict schemas elsewhere', async () => {
    const { tools } = await client.listTools();
    const schemaOf = (name: string) => tools.find((tool) => tool.name === name)?.inputSchema;
    expect(schemaOf('query')).toMatchObject({
      properties: { group_by: {}, include_private: {} },
      additionalProperties: false,
    });
    expect(schemaOf('search')).toMatchObject({ additionalProperties: false });
    expect(schemaOf('get_document')).toMatchObject({ required: ['id'] });
    expect(schemaOf('reextract_document')).toMatchObject({
      required: ['id'],
      additionalProperties: false,
    });
    expect(schemaOf('list_documents')).toMatchObject({
      properties: { status: {}, type: {}, entity: {}, private: {}, limit: {}, offset: {} },
      additionalProperties: false,
    });
  });

  describe('search', () => {
    const idsOf = async (args: Readonly<Record<string, unknown>>) =>
      hits.parse((await callTool(client, 'search', args)).body).results.map(({ id }) => id);

    it('returns private documents only when include_private is true', async () => {
      expect(await idsOf({ query: 'zircon' })).toEqual([publicId]);
      expect((await idsOf({ query: 'zircon', include_private: true })).toSorted()).toEqual(
        [publicId, privateId].toSorted(),
      );
    });

    it('refuses an argument the schema does not know', async () => {
      const result = await client.callTool({
        name: 'search',
        arguments: { query: 'zircon', includePrivate: true },
      });
      expect(result.isError).toBe(true);
    });

    it('answers invalid_request for a character Postgres cannot hold', async () => {
      const error = await failureOf('search', { query: 'zircon', filters: { type: 'a\u0000b' } });
      expect(error.code).toBe('invalid_request');
    });
  });

  describe('query', () => {
    it('leaves private documents out unless include_private is true', async () => {
      const idsOf = async (args: Readonly<Record<string, unknown>>) =>
        rows.parse((await callTool(client, 'query', args)).body).rows.map(({ id }) => id);
      expect(await idsOf({})).toEqual([publicId]);
      expect((await idsOf({ include_private: true })).toSorted()).toEqual(
        [publicId, privateId].toSorted(),
      );
    });

    it('answers the errors of the DSL itself, as REST does', async () => {
      const error = await failureOf('query', {
        where: [['core.isuer', '=', 'x']],
        colour: 'blue',
      });
      expect(error).toMatchObject({
        code: 'invalid_query',
        errors: [{ code: 'invalid_query', path: [] }],
      });
      expect(error.message).toBe('The query was refused.');
      const unknownField = await failureOf('query', { where: [['core.isuer', '=', 'x']] });
      expect(unknownField).toMatchObject({
        code: 'invalid_query',
        errors: [{ code: 'unknown_field', suggestion: 'core.issuer' }],
      });
    });
  });

  describe('get_document and get_status', () => {
    it('returns a private document asked for by its id', async () => {
      const { isError, body } = await callTool(client, 'get_document', {
        id: privateId,
        include: ['text'],
      });
      expect(isError).toBe(false);
      expect(body).toMatchObject({
        id: privateId,
        private: true,
        text: { content: 'Synthetic zircon payslip of the workshop' },
      });
    });

    it('gives why a document is flagged in its review part', async () => {
      const id = await harness.addDocument([], {
        status: 'needs_review',
        confidence: 0.4,
        core: { reference: 'SYN-1' },
        provenance: {
          reference: { model: 'm', schema_version: null, confidence: 0.4, page: 1, quote: 'SYN-1' },
          '@pipeline': { type: { model: 'm', confidence: 0.9, outcome: 'existing' } },
        },
      });
      const { body } = await callTool(client, 'get_document', { id, include: ['review'] });
      expect(body).toMatchObject({
        review: {
          threshold: 0.7,
          reasons: ['low_confidence'],
          values: [{ name: 'reference', confidence: 0.4, quote: 'SYN-1', doubtful: true }],
        },
      });
    });

    it('answers document_not_found for an unknown id', async () => {
      expect((await failureOf('get_document', { id: 'doc_unknown' })).code).toBe(
        'document_not_found',
      );
    });

    it('gives the status of a document, with the end of its processing log', async () => {
      const { body } = await callTool(client, 'get_status', { id: publicId });
      const { updated_at: updatedAt, ...rest } = z
        .looseObject({ updated_at: z.iso.datetime() })
        .parse(body);
      expect(updatedAt).not.toBe('');
      expect(rest).toEqual({
        id: publicId,
        status: 'indexed',
        state: 'current',
        error: null,
        events: [],
        analysis_pending: false,
        job: null,
      });
      const failing = await harness.addDocument([], { status: 'failed', error: 'no_text' });
      for (let attempt = 1; attempt <= 12; attempt += 1) {
        await harness.database.db.transaction((tx) =>
          recordDocumentEvent(tx, failing, { stage: 'text', outcome: 'retrying', attempt }),
        );
      }
      await harness.database.db.transaction((tx) =>
        recordDocumentEvent(tx, failing, {
          stage: 'text',
          outcome: 'failed',
          status: 'failed',
          errorCode: 'no_text',
          retryable: false,
        }),
      );
      const failed = await callTool(client, 'get_status', { id: failing });
      const { events } = z
        .object({ events: z.array(z.looseObject({ attempt: z.number().nullable() })) })
        .parse(failed.body);
      expect(events.map(({ attempt }) => attempt)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, null]);
      expect(failed.body).toMatchObject({ status: 'failed', error: 'no_text' });
      expect(events.at(-1)).toMatchObject({
        stage: 'text',
        outcome: 'failed',
        error_code: 'no_text',
        retryable: false,
      });
    });

    it('says a document received with no event yet waits for a worker', async () => {
      const id = await harness.addDocument([], { status: 'received' });
      await harness.database.db
        .insert(jobs)
        .values({ kind: 'process_document', payload: { documentId: id } });
      const { isError, body } = await callTool(client, 'get_status', { id });
      expect(isError).toBe(false);
      expect(body).toMatchObject({
        id,
        status: 'received',
        events: [],
        analysis_pending: true,
        job: {
          kind: 'process_document',
          state: 'queued',
          attempts: 0,
          max_attempts: 3,
          waiting_for: 'worker',
          jobs_ahead: 0,
        },
      });
    });

    it('queues a failed document again and answers its new status', async () => {
      const id = await harness.addDocument([], {
        status: 'failed',
        error: 'model_provider_failed',
      });
      const { isError, body } = await callTool(client, 'retry_document', { id });
      expect(isError).toBe(false);
      expect(body).toEqual({ id, status: 'received', state: 'current', error: null });
    });

    it('refuses to retry a document whose processing did not fail', async () => {
      expect((await failureOf('retry_document', { id: publicId })).code).toBe(
        'document_not_failed',
      );
    });

    it('queues the type of a settled document again and answers its status', async () => {
      const id = await harness.addDocument([], { status: 'needs_review' });
      const { isError, body } = await callTool(client, 'reclassify_document', {
        id,
        hint: 'a payslip',
        new_type: true,
      });
      expect(isError).toBe(false);
      expect(body).toEqual({ id, status: 'needs_review', state: 'current', error: null });
      expect((await failureOf('reclassify_document', { id })).code).toBe('document_not_settled');
    });

    it('queues the documents flagged untyped in one call, then skips them', async () => {
      const id = await harness.addDocument([], {
        status: 'needs_review',
        provenance: { '@pipeline': { type: { model: 'm', confidence: 0, outcome: 'untyped' } } },
      });
      const first = await callTool(client, 'reclassify_flagged_documents', {
        reason: 'type_untyped',
      });
      expect(first.isError).toBe(false);
      expect(first.body).toMatchObject({ queued: 1, remaining: 0 });
      expect((await callTool(client, 'get_status', { id })).body).toMatchObject({
        job: { kind: 'reclassify_document', state: 'queued' },
      });
      const second = await callTool(client, 'reclassify_flagged_documents', {
        reason: 'type_untyped',
      });
      expect(second.body).toMatchObject({ queued: 0, remaining: 0 });
    });

    it('queues the values of a settled document again and answers its status', async () => {
      const id = await harness.addDocument([], { status: 'needs_review' });
      const { isError, body } = await callTool(client, 'reextract_document', { id });
      expect(isError).toBe(false);
      expect(body).toEqual({ id, status: 'needs_review', state: 'current', error: null });
      expect((await callTool(client, 'get_status', { id })).body).toMatchObject({
        analysis_pending: true,
        job: { kind: 'reextract_document', state: 'queued' },
      });
      expect((await failureOf('reextract_document', { id })).code).toBe('document_not_settled');
      expect((await failureOf('reclassify_document', { id })).code).toBe('document_not_settled');
    });

    it('refuses to extract again a document that is not settled, or that no document is', async () => {
      const id = await harness.addDocument([], { status: 'failed', error: 'no_text' });
      expect((await failureOf('reextract_document', { id })).code).toBe('document_not_settled');
      expect(
        (await failureOf('reextract_document', { id: 'doc_01JC0000000000000000000000' })).code,
      ).toBe('document_not_found');
    });

    it('refuses to reclassify a document that is not settled', async () => {
      const id = await harness.addDocument([], { status: 'failed', error: 'no_text' });
      expect((await failureOf('reclassify_document', { id })).code).toBe('document_not_settled');
    });
  });

  describe('list_documents', () => {
    const page = z.object({
      documents: z.array(
        z.object({
          id: z.string(),
          status: z.string(),
          private: z.boolean(),
          review_reasons: z.array(z.string()),
        }),
      ),
      total: z.number(),
      has_more: z.boolean(),
    });
    const listOf = async (args: Readonly<Record<string, unknown>>) =>
      page.parse((await callTool(client, 'list_documents', args)).body);

    it('lists the documents flagged for review and why, private ones only when asked for', async () => {
      const flagged = await harness.addDocument([], {
        status: 'needs_review',
        confidence: 0.5,
        provenance: {
          '@pipeline': {
            extraction: { model: 'fake', schema_version: 1, truncated: false, rejected_values: 1 },
          },
        },
      });
      const hidden = await harness.addDocument([], { status: 'needs_review', private: true });
      const queue = await listOf({ status: 'needs_review' });
      expect(queue.documents.map(({ status }) => status)).not.toContain('indexed');
      expect(queue.documents.map(({ id }) => id)).toContain(flagged);
      expect(queue.documents.map(({ id }) => id)).not.toContain(hidden);
      expect(queue.documents.find(({ id }) => id === flagged)?.review_reasons).toEqual([
        'low_confidence',
        'rejected_values',
      ]);
      const all = await listOf({ status: 'needs_review', private: 'include' });
      expect(all.documents.map(({ id }) => id)).toEqual(expect.arrayContaining([flagged, hidden]));
      expect(all.total).toBe(queue.total + 1);
    });

    it('pages like the REST list', async () => {
      const first = await listOf({ limit: 1 });
      expect(first.documents).toHaveLength(1);
      expect(first.has_more).toBe(first.total > 1);
      const second = await listOf({ limit: 1, offset: 1 });
      expect(second.documents[0]?.id).not.toBe(first.documents[0]?.id);
    });

    it('refuses a status that is not one, and an argument the schema does not know', async () => {
      const deleted = await client.callTool({
        name: 'list_documents',
        arguments: { status: 'deleted' },
      });
      const unknown = await client.callTool({
        name: 'list_documents',
        arguments: { include_private: true },
      });
      expect([deleted.isError, unknown.isError]).toEqual([true, true]);
    });
  });

  describe('ingest', () => {
    const file = Buffer.from(syntheticPdf('ingest tool')).toString('base64');

    it('stores a base64 file from MCP, and gives the same document for the same bytes', async () => {
      const first = await callTool(client, 'ingest', {
        file,
        filename: 'note.pdf',
        hint: 'a note',
      });
      const created = z
        .object({ id: z.string(), status: z.string(), duplicate: z.boolean() })
        .parse(first.body);
      expect(created).toMatchObject({ status: 'received', duplicate: false });
      const stored = await callTool(client, 'get_document', { id: created.id });
      expect(stored.body).toMatchObject({ source: 'mcp', hint: 'a note', private: false });
      const again = await callTool(client, 'ingest', { file, filename: 'other.pdf' });
      expect(again.body).toMatchObject({ id: created.id, duplicate: true });
    });

    it('refuses a file larger than the limit with the code of REST', async () => {
      const large = Buffer.alloc(harness.api.maxFileSize + 1, 1).toString('base64');
      const error = await failureOf('ingest', { file: large, filename: 'large.pdf' });
      expect(error).toMatchObject({
        code: 'file_too_large',
        max_file_size: harness.api.maxFileSize,
      });
    });

    it('answers not_implemented for a URL', async () => {
      const error = await failureOf('ingest', { url: 'http://127.0.0.1/a.pdf', filename: 'a.pdf' });
      expect(error.code).toBe('not_implemented');
    });

    it('refuses a call with both a file and a URL, or neither', async () => {
      const both = await client.callTool({
        name: 'ingest',
        arguments: { file, url: 'http://127.0.0.1/a.pdf', filename: 'a.pdf' },
      });
      const neither = await client.callTool({ name: 'ingest', arguments: { filename: 'a.pdf' } });
      expect([both.isError, neither.isError]).toEqual([true, true]);
    });
  });

  describe('describe_types and list_entities', () => {
    it('answers with the registry and the entities', async () => {
      expect((await callTool(client, 'describe_types')).body).toEqual({ types: [] });
      expect((await callTool(client, 'list_entities')).body).toEqual({ entities: [], total: 0 });
    });
  });

  describe('a feature this build does not provide', () => {
    it.each([
      ['update_document', { id: 'doc_x', private: true }],
      ['list_pending_changes', {}],
      ['apply_change', { id: 'chg_x', decision: 'apply' }],
      ['upcoming', { from: '2026-01-01', to: '2026-12-31' }],
      ['timeline', { subject: 'sub_x' }],
      ['recall', { query: 'zircon' }],
      ['get_subject', { query: 'zircon' }],
      ['suggest_type', { request: 'Synthetic invoices of a workshop' }],
    ])('answers not_implemented from %s, as REST answers 501', async (name, args) => {
      expect((await failureOf(name, args)).code).toBe('not_implemented');
    });
  });
});

describe('the tools of a bound feature', () => {
  let harness: McpHarness;

  beforeAll(async () => {
    harness = await createMcpHarness();
  });

  afterAll(async () => {
    await harness.dispose();
  });

  it('hand the knowledge layer its input under its own names', async () => {
    const received: unknown[] = [];
    const client = await harness.connect({
      timeline: (input) => {
        received.push(input);
        return Promise.resolve({ items: [], truncated: false });
      },
      getSubject: (input) => {
        received.push(input);
        return Promise.resolve({ found: false, suggestions: [] });
      },
    });
    expect((await callTool(client, 'timeline', { entity: 'ent_x' })).body).toEqual({
      items: [],
      truncated: false,
    });
    await callTool(client, 'get_subject', { id: 'sub_x', as_of: '2026-05-01' });
    expect(received).toEqual([
      { entity: 'ent_x', limit: DEFAULT_TIMELINE_LIMIT, includePrivate: false },
      { id: 'sub_x', asOf: '2026-05-01', includePrivate: false },
    ]);
  });

  it('hands a correction its confirmed values', async () => {
    const received: unknown[] = [];
    const id = await harness.addDocument([]);
    const client = await harness.connect({
      correctDocument: (input) => {
        received.push(input);
        return Promise.resolve({ ok: true });
      },
    });
    const { isError } = await callTool(client, 'update_document', {
      id,
      type: 'note',
      confirm: { reference: 'SYN-1' },
    });
    expect(isError).toBe(false);
    expect(received).toEqual([{ id, type: 'note', confirm: { reference: 'SYN-1' } }]);
  });

  it('hands a correction the key dates it sets', async () => {
    const received: unknown[] = [];
    const id = await harness.addDocument([]);
    const client = await harness.connect({
      correctDocument: (input) => {
        received.push(input);
        return Promise.resolve({ ok: true });
      },
    });
    const keyDates = [{ kind: 'event', date: '2026-05-04', label: 'Situation date' }];
    const { isError } = await callTool(client, 'update_document', {
      id,
      core: { key_dates: keyDates },
    });
    expect(isError).toBe(false);
    expect(received).toEqual([{ id, core: { key_dates: keyDates } }]);
  });

  it('answers internal_error for an unexpected failure, reported and never quoted', async () => {
    const client = await harness.connect({
      listChanges: () => Promise.reject(new Error('synthetic secret detail')),
    });
    const { isError, body } = await callTool(client, 'list_pending_changes');
    expect(isError).toBe(true);
    expect(body).toEqual({
      error: { code: 'internal_error', message: 'The server failed to answer this request.' },
    });
    expect(harness.reported.map(({ operation }) => operation)).toEqual(['list_pending_changes']);
  });
});
