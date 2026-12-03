import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SourceFileUnavailableError } from '../../ingest/document-file.ts';
import { TEST_MAX_FILE_SIZE } from '../../ingest/harness.test-helper.ts';
import type { FileMetadata } from '../../testing/fake-drive.ts';
import { syntheticPdf } from '../../testing/synthetic-files.ts';
import { pollSource } from '../poll.ts';
import { createDriveHarness, type DriveHarness } from './gdrive.test-helper.ts';

describe('a new version of a Drive file that cannot be read', () => {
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

  const ingested = async () => {
    const { drive } = harness.google;
    const folder = drive.folder('Contracts');
    const file = drive.file('contract.pdf', folder, syntheticPdf('version 1'));
    const source = await harness.addDriveSource(folder);
    await harness.poll(source);
    const [document] = await harness.liveDocuments();
    if (document === undefined) throw new Error('The file was not ingested');
    return { file, source, document };
  };

  const originRemovedAt = async () => {
    const [origin, ...others] = await harness.origins();
    expect(others).toEqual([]);
    return origin?.removedAt;
  };

  it.each<{
    readonly version: string;
    readonly bytes: Uint8Array;
    readonly metadata?: FileMetadata;
    readonly skipped: number;
  }>([
    {
      version: 'over the size limit',
      bytes: new Uint8Array(TEST_MAX_FILE_SIZE + 1),
      skipped: 1,
    },
    {
      version: 'of a format no reader supports',
      bytes: new TextEncoder().encode('no format at all'),
      skipped: 1,
    },
    {
      version: 'listed without a checksum',
      bytes: syntheticPdf('version 2'),
      metadata: { withoutChecksum: true },
      skipped: 1,
    },
    {
      version: 'of a type never taken',
      bytes: syntheticPdf('version 2'),
      metadata: { name: 'contract.mov', mimeType: 'video/quicktime' },
      skipped: 0,
    },
  ])(
    'marks the origin of the old version removed for a version $version',
    async ({ bytes, metadata, skipped }) => {
      const { file, source, document } = await ingested();

      harness.google.drive.update(file, bytes, metadata);
      await harness.poll(source);

      expect(await originRemovedAt()).toBeInstanceOf(Date);
      expect((await harness.liveDocuments()).map(({ id }) => id)).toEqual([document.id]);
      await expect(harness.sourceFiles().open(document.id)).rejects.toBeInstanceOf(
        SourceFileUnavailableError,
      );
      expect(await harness.lastRun(source)).toMatchObject({ skipped, removed: 1, error: null });
    },
  );

  it('keeps the origin of the same bytes listed again over a lowered size limit', async () => {
    const { file, source, document } = await ingested();

    harness.google.drive.update(file, syntheticPdf('version 1'), { name: 'renamed.pdf' });
    await pollSource({ ...harness.deps(), maxFileSize: 16 }, source, new AbortController().signal);

    expect(await originRemovedAt()).toBeNull();
    await expect(harness.sourceFiles().open(document.id)).resolves.toBeDefined();
    expect(await harness.lastRun(source)).toMatchObject({ skipped: 1, removed: 0 });
  });

  it('keeps the origin of the same bytes renamed to a type never taken', async () => {
    const { file, source, document } = await ingested();

    harness.google.drive.update(file, syntheticPdf('version 1'), {
      name: 'contract.mov',
      mimeType: 'video/quicktime',
    });
    await harness.poll(source);

    expect(await originRemovedAt()).toBeNull();
    await expect(harness.sourceFiles().open(document.id)).resolves.toBeDefined();
  });
});
