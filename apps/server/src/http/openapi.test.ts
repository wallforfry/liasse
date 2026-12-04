import { Validator } from '@seriousme/openapi-schema-validator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpHarness, type HttpHarness } from './harness.test-helper.ts';

const documentSchema = z.looseObject({
  openapi: z.string(),
  paths: z.record(z.string(), z.record(z.string(), z.looseObject({}))),
  components: z.looseObject({ securitySchemes: z.record(z.string(), z.unknown()) }),
});

// The web UI and the auth server are no part of the contract of the API.
const OUTSIDE_THE_CONTRACT = ['/', '/ui/*', '/api/auth/*', '/.well-known/*'];

// `/documents/:id` in Hono is `/documents/{id}` in OpenAPI.
const openApiPath = (path: string): string => path.replaceAll(/:([A-Za-z]+)/g, '{$1}');

describe('GET /openapi.json', () => {
  let harness: HttpHarness;
  let raw: unknown;

  beforeAll(async () => {
    harness = await createHttpHarness();
    raw = await (await harness.call('/openapi.json')).json();
  });

  afterAll(async () => {
    await harness.dispose();
  });

  it('is a valid OpenAPI 3.1 document', async () => {
    const validator = new Validator();
    const result = await validator.validate(z.record(z.string(), z.unknown()).parse(raw));
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
    expect(validator.version).toBe('3.1');
  });

  it('describes every route the application registers, and no other', () => {
    const registered = harness.app.routes
      .filter(({ method, path }) => method !== 'ALL' && !OUTSIDE_THE_CONTRACT.includes(path))
      .map(({ method, path }) => `${method} ${openApiPath(path)}`);
    const { paths } = documentSchema.parse(raw);
    const described = Object.entries(paths).flatMap(([path, operations]) =>
      Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(new Set(registered).size).toBeGreaterThanOrEqual(17);
    expect(described.toSorted()).toEqual([...new Set(registered)].toSorted());
  });

  it('documents request bodies and parameters from the schemas that validate them', () => {
    const { paths } = documentSchema.parse(raw);
    const text = JSON.stringify(paths);
    expect(JSON.stringify(paths['/search']?.post)).toContain('include_private');
    expect(JSON.stringify(paths['/query']?.post)).toContain('group_by');
    expect(JSON.stringify(paths['/documents']?.post)).toContain('multipart/form-data');
    expect(JSON.stringify(paths['/documents/{id}']?.get)).toContain('text_offset');
    expect(text).not.toContain('storage_key');
  });

  it('documents the answers of the knowledge routes from the schemas that define them', () => {
    const { paths } = documentSchema.parse(raw);
    const answer = (path: string) => JSON.stringify(paths[path]?.get?.responses);
    expect(answer('/subjects')).toContain('document_count');
    expect(answer('/upcoming')).toContain('notice_deadline');
    expect(answer('/subjects')).toContain('truncated');
  });

  it('documents the statuses the job routes answer, and no other', () => {
    const { paths } = documentSchema.parse(raw);
    const statuses = (path: string, method: string) =>
      Object.keys(z.record(z.string(), z.unknown()).parse(paths[path]?.[method]?.responses));
    expect(statuses('/jobs', 'get')).toEqual(['200', '400', '401']);
    expect(statuses('/jobs/{id}/cancel', 'post')).toEqual(['204', '400', '401', '404']);
    expect(statuses('/jobs/{id}/retry', 'post')).toEqual(['202', '400', '401', '404']);
    expect(statuses('/jobs/{id}', 'delete')).toEqual(['204', '400', '401', '404']);
  });

  it('documents the statuses the source routes answer, and no other', () => {
    const { paths } = documentSchema.parse(raw);
    const statuses = (path: string, method: string) =>
      Object.keys(z.record(z.string(), z.unknown()).parse(paths[path]?.[method]?.responses));
    expect(statuses('/sources', 'post')).toEqual(['201', '400', '401', '413', '415']);
    expect(statuses('/sources/{id}', 'patch')).toEqual(['200', '400', '401', '404', '413', '415']);
    expect(statuses('/sources/{id}/run', 'post')).toEqual(['202', '400', '401', '404', '409']);
    expect(statuses('/sources/google/complete', 'post')).toEqual([
      '200',
      '400',
      '401',
      '413',
      '415',
      '503',
    ]);
    expect(statuses('/documents/{id}/file', 'get')).toEqual([
      '200',
      '400',
      '401',
      '404',
      '409',
      '410',
      '503',
    ]);
  });

  it('declares the three credentials and marks /health, the onboarding and the return from Google as public', () => {
    const { paths, components } = documentSchema.parse(raw);
    expect(Object.keys(components.securitySchemes).toSorted()).toEqual([
      'bearerAuth',
      'sessionCookie',
      'signedUrl',
    ]);
    const open = Object.entries(paths).flatMap(([path, operations]) =>
      Object.entries(operations)
        .filter(([, operation]) => JSON.stringify(operation.security ?? []) === '[]')
        .map(([method]) => `${method} ${path}`),
    );
    expect(open.toSorted()).toEqual([
      'get /api/setup',
      'get /health',
      'get /sources/google/callback',
      'post /api/setup',
      'post /api/setup/check',
    ]);
  });
});
