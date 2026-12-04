import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { documents } from '../db/schema/documents.ts';
import { jobs } from '../db/schema/jobs.ts';
import { settings as settingsTable } from '../db/schema/settings.ts';
import { ingestionSources } from '../db/schema/sources.ts';
import { createDriveHarness, type DriveHarness } from '../sources/gdrive/gdrive.test-helper.ts';
import { createGoogleOAuth } from '../sources/google/oauth-client.ts';
import { openSourceSecret } from '../sources/secret.ts';
import { syntheticPdf } from '../testing/synthetic-files.ts';
import {
  addSource,
  queuedPolls,
  sourcesContext,
  storedSource,
  TEST_REDIRECT_URI,
  TEST_SECRETS,
} from '../sources/sources.test-helper.ts';
import { completeGoogleConsent, startGoogleConsent } from './google-consent.ts';
import { createSource } from './sources.ts';

const SESSION = 'session-synthetic-1';

describe('the consent of Google for a Drive source', () => {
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

  // A Drive source created as the web UI does: without an authorization yet.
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

  const tokenOf = async (id: string) => {
    const { secret } = await storedSource(db(), id);
    return openSourceSecret(TEST_SECRETS, id, secret);
  };

  it('asks for offline read access to Drive, with PKCE, back to PUBLIC_URL', async () => {
    const id = await unconnected();
    const { url } = await startGoogleConsent(harness.context(), id, SESSION);
    const query = new URL(url).searchParams;
    expect(Object.fromEntries(query)).toMatchObject({
      client_id: harness.google.client.clientId,
      redirect_uri: TEST_REDIRECT_URI,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive.readonly',
      access_type: 'offline',
      prompt: 'consent',
      code_challenge_method: 'S256',
    });
    expect(query.get('state')).not.toContain(SESSION);
  });

  it('seals the refresh token in the source, which then runs', async () => {
    const id = await unconnected();
    expect(await queuedPolls(db())).toHaveLength(0);
    const { url } = await startGoogleConsent(harness.context(), id, SESSION);

    const result = await completeGoogleConsent(
      harness.context(),
      harness.google.consent(url),
      SESSION,
    );

    expect(result).toEqual({ outcome: 'connected', source_id: id });
    expect((await tokenOf(id)).state).toBe('set');
    expect(await queuedPolls(db())).toHaveLength(1);
  });

  it('clears the flag of a refused authorization, the one way out of it, and runs the source', async () => {
    const id = await unconnected();
    const connect = async () =>
      completeGoogleConsent(
        harness.context(),
        harness.google.consent((await startGoogleConsent(harness.context(), id, SESSION)).url),
        SESSION,
      );
    expect(await connect()).toEqual({ outcome: 'connected', source_id: id });
    await db()
      .update(ingestionSources)
      .set({ needsAttention: true })
      .where(eq(ingestionSources.id, id));
    await db().delete(jobs);

    expect(await connect()).toEqual({ outcome: 'connected', source_id: id });

    expect(await storedSource(db(), id)).toMatchObject({ needsAttention: false });
    expect(await queuedPolls(db())).toHaveLength(1);
  });

  it('queues again the documents of the source its refused credentials failed', async () => {
    const { drive } = harness.google;
    const folder = drive.folder('Invoices');
    drive.file('refused.pdf', folder, syntheticPdf('refused at the text stage'));
    drive.file('other-failure.pdf', folder, syntheticPdf('failed for another reason'));
    const elsewhere = drive.folder('Elsewhere');
    drive.file('other-source.pdf', elsewhere, syntheticPdf('refused at another source'));
    const id = await harness.addDriveSource(folder);
    const other = await harness.addDriveSource(elsewhere);
    await harness.poll(id);
    await harness.poll(other);
    const failWith = async (name: string, error: string) => {
      await db()
        .update(documents)
        .set({ status: 'failed', error })
        .where(eq(documents.originalName, name));
    };
    await failWith('refused.pdf', 'source_credentials_refused');
    await failWith('other-failure.pdf', 'text_extraction_failed');
    await failWith('other-source.pdf', 'source_credentials_refused');
    await db().delete(jobs);
    const { url } = await startGoogleConsent(harness.context(), id, SESSION);

    await completeGoogleConsent(harness.context(), harness.google.consent(url), SESSION);

    const states = Object.fromEntries(
      (await harness.liveDocuments()).map(({ originalName, status, error }) => [
        originalName,
        { status, error },
      ]),
    );
    expect(states).toEqual({
      'refused.pdf': { status: 'received', error: null },
      'other-failure.pdf': { status: 'failed', error: 'text_extraction_failed' },
      'other-source.pdf': { status: 'failed', error: 'source_credentials_refused' },
    });
    const queued = (await db().select().from(jobs)).filter(
      ({ kind }) => kind === 'process_document',
    );
    const [refused] = (await harness.liveDocuments()).filter(
      ({ originalName }) => originalName === 'refused.pdf',
    );
    expect(queued.map(({ payload }) => payload)).toEqual([{ documentId: refused?.id }]);
  });

  it('answers unavailable while Google fails or does not answer the exchange, binding nothing', async () => {
    const id = await unconnected();
    const failing = await startGoogleConsent(harness.context(), id, SESSION);
    harness.google.failToken(503);
    await expect(
      completeGoogleConsent(harness.context(), harness.google.consent(failing.url), SESSION),
    ).rejects.toMatchObject({ code: 'source_unavailable' });

    // Nothing listens where this context reaches Google.
    const unreachable = sourcesContext(db());
    const { url } = await startGoogleConsent(unreachable, id, SESSION);
    await expect(
      completeGoogleConsent(unreachable, harness.google.consent(url), SESSION),
    ).rejects.toMatchObject({ code: 'source_unavailable' });
    expect((await tokenOf(id)).state).toBe('unset');
  });

  it('exchanges the code with the signal of its caller, never one bounded by itself', async () => {
    const id = await unconnected();
    const context = harness.context();
    const received: AbortSignal[] = [];
    const recording = {
      ...context,
      google: {
        ...context.google,
        oauth: {
          ...context.google.oauth,
          exchange: (
            ...[client, exchange, signal]: Parameters<typeof context.google.oauth.exchange>
          ) => {
            received.push(signal);
            return context.google.oauth.exchange(client, exchange, signal);
          },
        },
      },
    };
    const { url } = await startGoogleConsent(recording, id, SESSION);
    const caller = new AbortController().signal;
    await completeGoogleConsent(recording, harness.google.consent(url), SESSION, caller);
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(caller);
  });

  it('answers unavailable when Google gives no answer to the exchange in time', async () => {
    const id = await unconnected();
    const context = harness.context();
    // A short bound, so that the test waits for the time out of the request itself.
    const impatient = {
      ...context,
      google: {
        ...context.google,
        oauth: createGoogleOAuth(harness.google.endpoints, { timeoutMs: 200 }),
      },
    };
    const { url } = await startGoogleConsent(impatient, id, SESSION);
    harness.google.stallToken();
    await expect(
      completeGoogleConsent(impatient, harness.google.consent(url), SESSION),
    ).rejects.toMatchObject({ code: 'source_unavailable' });
    expect((await tokenOf(id)).state).toBe('unset');
  });

  it('binds nothing for another session', async () => {
    const id = await unconnected();
    const { url } = await startGoogleConsent(harness.context(), id, SESSION);
    const result = await completeGoogleConsent(
      harness.context(),
      harness.google.consent(url),
      'session-synthetic-other',
    );
    expect(result).toEqual({ outcome: 'invalid' });
    expect((await tokenOf(id)).state).toBe('unset');
  });

  it('tells a declined consent apart', async () => {
    const id = await unconnected();
    const { url } = await startGoogleConsent(harness.context(), id, SESSION);
    const answer = harness.google.consent(url, { deny: true });
    expect(await completeGoogleConsent(harness.context(), answer, SESSION)).toEqual({
      outcome: 'denied',
      source_id: id,
    });
  });

  it('refuses and revokes a grant without the read access to Drive', async () => {
    const id = await unconnected();
    const { url } = await startGoogleConsent(harness.context(), id, SESSION);
    const answer = harness.google.consent(url, { scopes: ['openid'] });
    expect(await completeGoogleConsent(harness.context(), answer, SESSION)).toEqual({
      outcome: 'missing_scope',
      source_id: id,
    });
    expect(harness.google.revoked()).toHaveLength(1);
    expect((await tokenOf(id)).state).toBe('unset');
  });

  it('refuses a code exchanged with another verifier', async () => {
    const id = await unconnected();
    const first = await startGoogleConsent(harness.context(), id, SESSION);
    const second = await startGoogleConsent(harness.context(), id, SESSION);
    // The code of the first consent, with the state, and so the verifier, of the second.
    const answer = {
      ...harness.google.consent(first.url),
      state: new URL(second.url).searchParams.get('state') ?? '',
    };
    expect(await completeGoogleConsent(harness.context(), answer, SESSION)).toEqual({
      outcome: 'refused',
      source_id: id,
    });
  });

  it('revokes no token another Drive source may share a grant with', async () => {
    const id = await unconnected();
    const connect = async () => {
      const { url } = await startGoogleConsent(harness.context(), id, SESSION);
      await completeGoogleConsent(harness.context(), harness.google.consent(url), SESSION);
    };
    await connect();
    await connect();
    expect(harness.google.revoked()).toEqual([]);
    const other = await unconnected();
    const { url } = await startGoogleConsent(harness.context(), other, SESSION);
    const answer = harness.google.consent(url, { scopes: ['openid'] });
    await completeGoogleConsent(harness.context(), answer, SESSION);
    expect(harness.google.revoked()).toEqual([]);
  });

  it('needs the Google client in the settings, and a Drive source', async () => {
    const id = await unconnected();
    const mailbox = await addSource(db());
    await expect(startGoogleConsent(harness.context(), mailbox, SESSION)).rejects.toMatchObject({
      code: 'source_kind_mismatch',
    });
    await db().delete(settingsTable);
    await expect(startGoogleConsent(harness.context(), id, SESSION)).rejects.toMatchObject({
      code: 'google_client_missing',
    });
  });
});
