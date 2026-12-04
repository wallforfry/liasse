import { gdriveSourceConfigSchema } from '@liasse/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitUntil } from '../../testing/async.ts';
import { type FakeGoogle, startFakeGoogle } from '../../testing/fake-google.ts';
import { syntheticPdf } from '../../testing/synthetic-files.ts';
import { SourceUnavailableError } from '../connector.ts';
import { createGoogleOAuth } from '../google/oauth-client.ts';
import { createDriveConnector } from './connector.ts';
import { createDriveApi } from './drive-client.ts';

describe('the Drive client', () => {
  let google: FakeGoogle;

  beforeEach(async () => {
    google = await startFakeGoogle();
  });

  afterEach(async () => {
    await google.close();
  });

  // The access token is asked for first, outside the bound of the requests.
  const api = async (timeoutMs: number) => {
    const token = await createGoogleOAuth(google.endpoints).accessToken(
      google.client,
      google.grant(),
      new AbortController().signal,
    );
    return createDriveApi(google.endpoints.drive, () => Promise.resolve(token), { timeoutMs });
  };

  it('gives up a download Drive does not answer, as unavailable', async () => {
    const file = google.drive.file('stalled.pdf', google.drive.rootId, syntheticPdf('stalled'));
    google.drive.stall(file);
    const drive = await api(200);
    await expect(drive.download(file, new AbortController().signal)).rejects.toBeInstanceOf(
      SourceUnavailableError,
    );
    await waitUntil(() => google.stalledDownloads().closed === 1);
  });

  it('answers a failure of Drive as unavailable, and a limit too', async () => {
    const failing = google.drive.file('failing.pdf', google.drive.rootId, syntheticPdf('a'));
    google.drive.refuse(failing, { status: 500, reason: 'backendError' });
    const limited = google.drive.file('limited.pdf', google.drive.rootId, syntheticPdf('b'));
    google.drive.refuse(limited, { status: 403, reason: 'userRateLimitExceeded' });
    const drive = await api(30_000);
    await expect(drive.download(failing)).rejects.toBeInstanceOf(SourceUnavailableError);
    await expect(drive.download(limited)).rejects.toBeInstanceOf(SourceUnavailableError);
  });

  it('answers unavailable when its own bound ends the wait for an access token', async () => {
    const file = google.drive.file('a.pdf', google.drive.rootId, syntheticPdf('a'));
    // The bound of the Drive request ends first, as with the bounds of production.
    const oauth = createGoogleOAuth(google.endpoints, { timeoutMs: 2_000 });
    const refreshToken = google.grant();
    const drive = createDriveApi(
      google.endpoints.drive,
      (signal) => oauth.accessToken(google.client, refreshToken, signal),
      { timeoutMs: 200 },
    );
    google.stallToken();
    await expect(drive.file(file, new AbortController().signal)).rejects.toBeInstanceOf(
      SourceUnavailableError,
    );
  });

  it('answers unavailable when the body of an answer does not come in time', async () => {
    const file = google.drive.file('a.pdf', google.drive.rootId, syntheticPdf('a'));
    google.drive.stallBody(file);
    const drive = await api(200);
    await expect(drive.file(file, new AbortController().signal)).rejects.toBeInstanceOf(
      SourceUnavailableError,
    );
    google.stallToken(1, 'body');
    const oauth = createGoogleOAuth(google.endpoints, { timeoutMs: 200 });
    await expect(
      oauth.accessToken(google.client, google.grant(), new AbortController().signal),
    ).rejects.toBeInstanceOf(SourceUnavailableError);
  });

  it('answers unavailable when Google closes the connection in the body of a 503', async () => {
    google.failToken(503, 1, 'close');
    const oauth = createGoogleOAuth(google.endpoints);
    await expect(
      oauth.accessToken(google.client, google.grant(), new AbortController().signal),
    ).rejects.toBeInstanceOf(SourceUnavailableError);
  });

  it('answers unavailable when the body of a refusal does not come in time', async () => {
    google.failToken(400, 1, 'stall');
    const oauth = createGoogleOAuth(google.endpoints, { timeoutMs: 200 });
    await expect(
      oauth.accessToken(google.client, google.grant(), new AbortController().signal),
    ).rejects.toBeInstanceOf(SourceUnavailableError);
  });

  it('passes on the abort of its caller in the body of a 503', async () => {
    google.failToken(503, 1, 'stall');
    const caller = new AbortController();
    const realFetch = globalThis.fetch;
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (...request) => {
      const response = await realFetch(...request);
      caller.abort();
      return response;
    });
    try {
      const oauth = createGoogleOAuth(google.endpoints);
      const failure = await oauth
        .accessToken(google.client, google.grant(), caller.signal)
        .catch((error: unknown) => error);
      expect(failure).toBe(caller.signal.reason);
    } finally {
      fetched.mockRestore();
    }
  });

  it('opens a file with the signal of its reader, never one bounded by itself', async () => {
    const bytes = syntheticPdf('read');
    const file = google.drive.file('a.pdf', google.drive.rootId, bytes);
    const oauth = createGoogleOAuth(google.endpoints);
    const received: AbortSignal[] = [];
    const connector = createDriveConnector({
      oauth: {
        ...oauth,
        accessToken: (client, refreshToken, signal) => {
          received.push(signal);
          return oauth.accessToken(client, refreshToken, signal);
        },
      },
      client: () => Promise.resolve(google.client),
      drive: google.endpoints.drive,
    });
    const reader = new AbortController().signal;
    await connector.openFile?.(
      gdriveSourceConfigSchema.parse({ folder_id: 'root' }),
      google.grant(),
      { externalId: file, checksum: null },
      reader,
    );
    expect(received[0]).toBe(reader);
  });
});
