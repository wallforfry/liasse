import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { syntheticPdf } from '../../testing/synthetic-files.ts';
import { createDriveHarness, type DriveHarness } from './gdrive.test-helper.ts';

describe('a folder leaving the tree of a Drive source', () => {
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

  const names = async () =>
    (await harness.liveDocuments()).map(({ originalName }) => originalName).sort();

  const removedOf = async (externalId: string) =>
    (await harness.origins()).find((origin) => origin.externalId === externalId)?.removedAt;

  const documentNamed = async (name: string) => {
    const document = (await harness.liveDocuments()).find(
      ({ originalName }) => originalName === name,
    );
    if (document === undefined) throw new Error(`No live document ${name}`);
    return document;
  };

  // A folder leaving the tree is listed from its top down, two entries a page: a file
  // placed in it or in its subfolder is listed before or after what it is checked against.
  it.each(['in the folder', 'in its subfolder'])(
    'keeps a file of a folder leaving the tree that a shortcut of the tree reaches (%s)',
    async (place) => {
      const { drive } = harness.google;
      const tree = drive.folder('Tree');
      const leaving = drive.folder('Leaving', tree);
      const deep = drive.folder('Deep', leaving);
      drive.file('filler one.pdf', leaving, syntheticPdf('filler one'));
      const reached = drive.file(
        'reached.pdf',
        place === 'in the folder' ? leaving : deep,
        syntheticPdf('reached'),
      );
      drive.file('filler two.pdf', deep, syntheticPdf('filler two'));
      drive.shortcut('to reached', tree, reached);
      const source = await harness.addDriveSource(tree);
      await harness.poll(source);

      drive.move(leaving, drive.rootId);
      await harness.poll(source);

      expect(await removedOf(reached)).toBeNull();
      const { id } = await documentNamed('reached.pdf');
      await expect(harness.sourceFiles().open(id)).resolves.toBeDefined();
    },
  );

  it.each(['target first', 'shortcut first'])(
    'removes the targets that only shortcuts of a folder leaving the tree reached (%s)',
    async (order) => {
      const { drive } = harness.google;
      const tree = drive.folder('Tree');
      const leaving = drive.folder('Leaving', tree);
      const deep = drive.folder('Deep', leaving);
      const outside = drive.file('outside.pdf', drive.folder('Outside'), syntheticPdf('outside'));
      const inner = drive.file(
        'inner.pdf',
        order === 'target first' ? leaving : deep,
        syntheticPdf('inner'),
      );
      const shortcuts = order === 'target first' ? deep : leaving;
      drive.shortcut('to inner', shortcuts, inner);
      drive.shortcut('to outside', shortcuts, outside);
      const source = await harness.addDriveSource(tree);
      await harness.poll(source);
      expect(await names()).toEqual(['inner.pdf', 'outside.pdf']);

      drive.move(leaving, drive.rootId);
      await harness.poll(source);

      expect(await removedOf(inner)).toBeInstanceOf(Date);
      expect(await removedOf(outside)).toBeInstanceOf(Date);
      expect(await harness.lastRun(source)).toMatchObject({ removed: 2, error: null });
    },
  );

  it('keeps a file of a folder leaving the tree that a shortcut kept elsewhere also reaches', async () => {
    const { drive } = harness.google;
    const tree = drive.folder('Tree');
    const leaving = drive.folder('Leaving', tree);
    const shared = drive.file('shared.pdf', leaving, syntheticPdf('shared'));
    drive.shortcut('to shared, leaving', leaving, shared);
    drive.shortcut('to shared, staying', tree, shared);
    const source = await harness.addDriveSource(tree);
    await harness.poll(source);

    drive.move(leaving, drive.rootId);
    await harness.poll(source);

    expect(await removedOf(shared)).toBeNull();
  });
});
