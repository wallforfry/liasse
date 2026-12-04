import { buffer } from 'node:stream/consumers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteSource, updateSource } from '../api/sources.ts';
import {
  getDocumentFile,
  SourceFileChangedError,
  SourceFileUnavailableError,
} from '../ingest/document-file.ts';
import { syntheticPdf } from '../testing/synthetic-files.ts';
import { SourceCredentialsError, SourceUnavailableError } from './connector.ts';
import { createSourceFiles } from './files.ts';
import { createDriveConnector } from './gdrive/connector.ts';
import { createDriveHarness, type DriveHarness } from './gdrive/gdrive.test-helper.ts';
import { storedGoogleClient } from './google/client.ts';
import { createGoogleOAuth } from './google/oauth-client.ts';
import { openSourceSecret } from './secret.ts';
import { storedSource, TEST_SECRETS } from './sources.test-helper.ts';

describe('the file of a document kept at its source', () => {
  let harness: DriveHarness;

  beforeAll(async () => {
    harness = await createDriveHarness();
  });

  afterAll(async () => {
    await harness.dispose();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  // A Drive folder holding one file, read once.
  const ingested = async (bytes = syntheticPdf('served')) => {
    const { drive } = harness.google;
    const folder = drive.folder('Served');
    const file = drive.file('served.pdf', folder, bytes);
    const source = await harness.addDriveSource(folder);
    await harness.poll(source);
    const [document] = await harness.liveDocuments();
    if (document === undefined) throw new Error('The file was not ingested');
    return { file, source, id: document.id, bytes };
  };

  const fileOf = async (id: string) => {
    const file = await getDocumentFile(
      { ...harness.ingest.deps, sourceFiles: harness.sourceFiles() },
      id,
    );
    if (file === undefined) throw new Error('The document has no file');
    return file;
  };

  it('is streamed from Drive, the bytes that were indexed', async () => {
    const { id, bytes } = await ingested();
    const file = await fileOf(id);
    expect((await buffer(await file.stream())).equals(Buffer.from(bytes))).toBe(true);
    expect(Buffer.from(await file.bytes()).equals(Buffer.from(bytes))).toBe(true);
  });

  it('is refused as changed when Drive holds another version', async () => {
    const { id, file } = await ingested();
    harness.google.drive.update(file, syntheticPdf('another version'));
    await expect((await fileOf(id)).stream()).rejects.toBeInstanceOf(SourceFileChangedError);
  });

  it('is unavailable once trashed on Drive, before any run sees it', async () => {
    const { id, file } = await ingested();
    harness.google.drive.trash(file);
    await expect((await fileOf(id)).stream()).rejects.toBeInstanceOf(SourceFileUnavailableError);
  });

  it('is unavailable once a run marked its origin removed, even if Drive still serves it', async () => {
    const { id, file, source } = await ingested();
    harness.google.drive.move(file, harness.google.drive.rootId);
    await harness.poll(source);
    await expect((await fileOf(id)).stream()).rejects.toBeInstanceOf(SourceFileUnavailableError);
  });

  it('is out of reach, transiently, while its only source refuses its credentials', async () => {
    const { id, source } = await ingested();
    const { secret } = await storedSource(harness.ingest.database.db, source);
    const token = openSourceSecret(TEST_SECRETS, source, secret);
    await fetch(harness.google.endpoints.revoke, {
      method: 'POST',
      body: new URLSearchParams({ token: token.state === 'set' ? token.value : '' }),
    });
    await expect((await fileOf(id)).stream()).rejects.toBeInstanceOf(SourceCredentialsError);
  });

  it('is out of reach, transiently, while Google gives no access token in time', async () => {
    const { id } = await ingested();
    const { db } = harness.ingest.database;
    const { endpoints } = harness.google;
    // A fresh client, whose cache holds no access token, with a short bound.
    const gdrive = createDriveConnector({
      oauth: createGoogleOAuth(endpoints, { timeoutMs: 200 }),
      client: storedGoogleClient(db, TEST_SECRETS),
      drive: endpoints.drive,
    });
    const sourceFiles = createSourceFiles({
      db,
      secrets: TEST_SECRETS,
      connectors: { ...harness.deps().connectors, gdrive },
    });
    harness.google.stallToken();
    const file = await getDocumentFile({ ...harness.ingest.deps, sourceFiles }, id);
    await expect(file?.stream(new AbortController().signal)).rejects.toBeInstanceOf(
      SourceUnavailableError,
    );
  });

  it('is out of reach, transiently, while Drive fails to answer', async () => {
    const { id, file } = await ingested();
    harness.google.drive.refuse(file, { status: 503, reason: 'backendError' });
    await expect((await fileOf(id)).stream()).rejects.toBeInstanceOf(SourceUnavailableError);
  });

  // The same bytes in two folders, each read by a source: one document, two origins.
  const twoOrigins = async () => {
    const { drive } = harness.google;
    const bytes = syntheticPdf('kept twice');
    const firstFolder = drive.folder('First');
    const secondFolder = drive.folder('Second');
    const first = drive.file('first.pdf', firstFolder, bytes);
    const second = drive.file('second.pdf', secondFolder, bytes);
    // One after the other: the origin of the first source is the older, tried first.
    await harness.poll(await harness.addDriveSource(firstFolder));
    await harness.poll(await harness.addDriveSource(secondFolder));
    const [document] = await harness.liveDocuments();
    if (document === undefined) throw new Error('The file was not ingested');
    expect(await harness.origins()).toHaveLength(2);
    return { first, second, bytes, id: document.id };
  };

  it('is served by another origin while the first fails to answer', async () => {
    const { first, bytes, id } = await twoOrigins();
    harness.google.drive.refuse(first, { status: 503, reason: 'backendError' });
    const served = await buffer(await (await fileOf(id)).stream());
    expect(served.equals(Buffer.from(bytes))).toBe(true);
  });

  it('is never told gone while an origin only failed to answer', async () => {
    const { first, second, id } = await twoOrigins();
    harness.google.drive.refuse(first, { status: 503, reason: 'backendError' });
    harness.google.drive.trash(second);
    await expect((await fileOf(id)).stream()).rejects.toBeInstanceOf(SourceUnavailableError);
  });

  it('keeps the token of a deleted source while another Drive source holds one', async () => {
    const { source } = await ingested();
    await harness.addDriveSource(harness.google.drive.folder('Another'));
    await deleteSource(harness.context(), source);
    expect(harness.google.revoked()).toEqual([]);
  });

  it('is removed from a source pointed at another folder, until that folder holds it', async () => {
    const { id, source } = await ingested();
    const other = harness.google.drive.folder('Other');
    await updateSource(harness.context(), source, { kind: 'gdrive', config: { folder_id: other } });
    expect((await harness.origins())[0]?.removedAt).toBeInstanceOf(Date);
    await expect((await fileOf(id)).stream()).rejects.toBeInstanceOf(SourceFileUnavailableError);
  });

  it('is unavailable once its source is deleted, whose token is revoked', async () => {
    const { id, source } = await ingested();
    await deleteSource(harness.context(), source);
    expect(harness.google.revoked()).toHaveLength(1);
    await expect((await fileOf(id)).stream()).rejects.toBeInstanceOf(SourceFileUnavailableError);
  });
});
