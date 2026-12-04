import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { updateSource } from '../../api/sources.ts';
import { jobs } from '../../db/schema/jobs.ts';
import { createGate, type Gate } from '../../testing/async.ts';
import { syntheticPdf } from '../../testing/synthetic-files.ts';
import type { SourceChange, SourceConnectors } from '../connector.ts';
import { pollSource } from '../poll.ts';
import { sourcePollJob } from '../schedule.ts';
import { queuedPolls } from '../sources.test-helper.ts';
import { createDriveHarness, type DriveHarness } from './gdrive.test-helper.ts';

// The first item a run of these connectors opens waits for `release`, once `entered` opened.
const pausedAtFirstItem = (
  connectors: SourceConnectors,
  entered: Gate,
  release: Gate,
): SourceConnectors => {
  let paused = false;
  async function* pausing(changes: AsyncIterable<SourceChange>): AsyncGenerator<SourceChange> {
    for await (const change of changes) {
      const { item } = change;
      if (item === undefined || paused) {
        yield change;
        continue;
      }
      paused = true;
      const open = async () => {
        entered.open();
        await release.opened;
        return item.open();
      };
      yield { cursor: change.cursor, item: { ...item, open } };
    }
  }
  return {
    ...connectors,
    gdrive: {
      ...connectors.gdrive,
      connect: async (config, secret, signal) => {
        const session = await connectors.gdrive.connect(config, secret, signal);
        return { ...session, changes: (cursor) => pausing(session.changes(cursor)) };
      },
    },
  };
};

describe('a Drive source pointed at another folder while a run reads it', () => {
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

  it('records nothing of the former folder and reads the new one in the same run', async () => {
    const { db } = harness.ingest.database;
    const { drive } = harness.google;
    const former = drive.folder('Former');
    const next = drive.folder('Next');
    const kept = drive.file('former.pdf', former, syntheticPdf('former'));
    const read = drive.file('next.pdf', next, syntheticPdf('next'));
    const source = await harness.addDriveSource(former);
    await harness.poll(source);
    const late = drive.file('late.pdf', former, syntheticPdf('late'));
    const entered = createGate();
    const release = createGate();
    const deps = harness.deps();
    const run = pollSource(
      { ...deps, connectors: pausedAtFirstItem(deps.connectors, entered, release) },
      source,
      new AbortController().signal,
    );
    await entered.opened;

    await updateSource(harness.context(), source, { kind: 'gdrive', config: { folder_id: next } });
    // The run the save queued, as a worker takes it: it finds the lock held and ends.
    await harness.poll(source);
    await db.delete(jobs).where(eq(jobs.kind, sourcePollJob.name));
    release.open();
    await run;

    const origins = new Map((await harness.origins()).map((origin) => [origin.externalId, origin]));
    expect(origins.get(kept)?.removedAt).toBeInstanceOf(Date);
    // No origin, or one marked removed: none that serves the file.
    expect(origins.get(late)?.removedAt).not.toBeNull();
    expect(origins.get(read)?.removedAt).toBeNull();
    expect(await harness.lastRun(source)).toMatchObject({ ingested: 1, error: null });
    expect(await queuedPolls(db)).toHaveLength(1);
  });
});
