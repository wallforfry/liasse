import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createDriveHarness, type DriveHarness } from '../sources/gdrive/gdrive.test-helper.ts';
import { openSourceSecret } from '../sources/secret.ts';
import { lockDriveGrant } from '../sources/forget.ts';
import { addSource, storedSource, TEST_SECRETS } from '../sources/sources.test-helper.ts';
import { createGate, waitUntil } from '../testing/async.ts';
import { completeGoogleConsent, startGoogleConsent } from './google-consent.ts';
import { createSource, deleteSource, type SourcesContext } from './sources.ts';

const SESSION = 'session-synthetic-1';

const waitersSchema = z.tuple([z.object({ waiters: z.number().int() })]);

describe('the revocation of a Drive grant', () => {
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

  const db = () => harness.ingest.database.db;

  const unconnected = async () =>
    (
      await createSource(harness.context(), {
        kind: 'gdrive',
        name: 'Synthetic Drive',
        enabled: true,
        poll_interval_minutes: 5,
        private: false,
        config: { folder_id: 'root' },
      })
    ).id;

  const tokenOf = async (id: string) =>
    openSourceSecret(TEST_SECRETS, id, (await storedSource(db(), id)).secret);

  const heldToken = async (id: string): Promise<string> => {
    const token = await tokenOf(id);
    if (token.state !== 'set') throw new Error(`The source ${id} holds no token`);
    return token.value;
  };

  // The connectors of the harness, whose revocation runs `forget` first.
  const contextForgetting = (
    forget: (token: string, signal: AbortSignal) => Promise<void>,
  ): SourcesContext => {
    const context = harness.context();
    const { gdrive } = context.connectors;
    return {
      ...context,
      connectors: { ...context.connectors, gdrive: { ...gdrive, forget } },
    };
  };

  // Sessions of this database waiting for an advisory lock another one holds.
  const advisoryWaiters = async (): Promise<number> => {
    const [{ waiters }] = waitersSchema.parse(
      await db().execute(sql`
        SELECT count(*)::int AS waiters FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted
          AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
      `),
    );
    return waiters;
  };

  it('holds back a consent while a deletion decides on a revocation, until it revoked', async () => {
    const deleted = await harness.addDriveSource('root');
    const deletedToken = await heldToken(deleted);
    const connecting = await unconnected();
    const { url } = await startGoogleConsent(harness.context(), connecting, SESSION);
    const revoking = createGate();
    const revoked = createGate();
    const context = contextForgetting(async (token, signal) => {
      revoking.open();
      await revoked.opened;
      const { forget } = harness.context().connectors.gdrive;
      await forget?.(token, signal);
    });

    const deletion = deleteSource(context, deleted);
    await revoking.opened;
    const consent = completeGoogleConsent(context, harness.google.consent(url), SESSION);
    const stop = new AbortController();
    const first = await Promise.race([
      consent.then(() => 'sealed'),
      waitUntil(async () => (await advisoryWaiters()) > 0, { signal: stop.signal }).then(
        () => 'held back',
      ),
    ]);
    stop.abort();

    expect(first).toBe('held back');
    expect((await tokenOf(connecting)).state).toBe('unset');
    revoked.open();
    await deletion;
    expect(await consent).toEqual({ outcome: 'connected', source_id: connecting });
    expect((await tokenOf(connecting)).state).toBe('set');
    expect(harness.google.revoked()).toEqual([deletedToken]);
  });

  it('deletes a mailbox without waiting for the lock of the Drive grant', async () => {
    const mailbox = await addSource(db());
    const holding = createGate();
    const release = createGate();
    const holder = db().transaction(async (tx) => {
      await lockDriveGrant(tx);
      holding.open();
      await release.opened;
    });
    await holding.opened;

    const stop = new AbortController();
    const first = await Promise.race([
      deleteSource(harness.context(), mailbox).then(() => 'deleted'),
      waitUntil(async () => (await advisoryWaiters()) > 0, { signal: stop.signal }).then(
        () => 'held back',
      ),
    ]);
    stop.abort();
    release.open();
    await holder;

    expect(first).toBe('deleted');
    await expect(deleteSource(harness.context(), mailbox)).rejects.toMatchObject({
      code: 'source_not_found',
    });
  });

  it('revokes no token while another Drive source holds one, and the last one', async () => {
    const first = await harness.addDriveSource('root');
    const last = await harness.addDriveSource('root');
    const lastToken = await heldToken(last);

    await deleteSource(harness.context(), first);
    expect(harness.google.revoked()).toEqual([]);

    await deleteSource(harness.context(), last);
    expect(harness.google.revoked()).toEqual([lastToken]);
  });
});
