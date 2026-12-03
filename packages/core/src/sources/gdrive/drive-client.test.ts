import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitUntil } from '../../testing/async.ts';
import { type FakeGoogle, startFakeGoogle } from '../../testing/fake-google.ts';
import { syntheticPdf } from '../../testing/synthetic-files.ts';
import { SourceUnavailableError } from '../connector.ts';
import { createGoogleOAuth } from '../google/oauth-client.ts';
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
});
