import type { GoogleConsent, GoogleConsentAnswer, GoogleConsentResult } from '@liasse/contract';
import { eq } from 'drizzle-orm';
import { ingestionSources } from '../db/schema/sources.ts';
import { openConsentState, pkcePair, sealConsentState } from '../sources/google/consent.ts';
import { DRIVE_READONLY_SCOPE, GoogleAuthorizationError } from '../sources/google/oauth.ts';
import { cancelPolls, queuePollNow } from '../sources/schedule.ts';
import { forgetDriveToken } from '../sources/forget.ts';
import { requeueRefusedDocuments } from '../sources/requeue-refused.ts';
import { updateSourceSecret } from '../sources/secret.ts';
import { readSource } from '../sources/store.ts';
import { ApiError } from './errors.ts';
import type { SourcesContext } from './sources.ts';

const EXCHANGE_TIMEOUT_MS = 30_000;

/**
 * The consent page of Google for a Drive source, for the signed-in session `sessionId`:
 * read-only access to Drive, offline, with PKCE. Rejects with `source_not_found`,
 * `source_kind_mismatch` for a source of another kind, and `google_client_missing` while
 * the settings hold no Google client.
 */
export const startGoogleConsent = async (
  { db, secrets, google }: SourcesContext,
  sourceId: string,
  sessionId: string,
): Promise<GoogleConsent> => {
  const source = await readSource(db, sourceId);
  if (source === undefined) throw new ApiError('source_not_found', 'No source has this id.');
  if (source.kind !== 'gdrive') {
    throw new ApiError('source_kind_mismatch', 'Only a Drive source connects to Google.');
  }
  const client = await google.client();
  if (client === undefined) {
    throw new ApiError(
      'google_client_missing',
      'Save the client id and secret of your Google Cloud project in the settings first.',
    );
  }
  const { verifier, challenge } = pkcePair();
  return {
    url: google.oauth.consentUrl({
      clientId: client.clientId,
      redirectUri: google.redirectUri,
      scope: DRIVE_READONLY_SCOPE,
      state: sealConsentState(secrets, { sourceId, sessionId, verifier }),
      codeChallenge: challenge,
    }),
  };
};

// Stores the refresh token as the source's secret, which clears the flag of refused
// credentials and runs an enabled source at once, and queues again the documents the refused
// credentials failed. Resolves to false when the source is
// gone or no longer a Drive source. The token it replaces is left to end on its own: it
// may belong to the grant the new one is part of.
const sealGrant = (
  { db, secrets }: Pick<SourcesContext, 'db' | 'secrets'>,
  sourceId: string,
  refreshToken: string,
): Promise<boolean> =>
  db.transaction(async (tx) => {
    const [row] = await tx
      .select({ kind: ingestionSources.kind, enabled: ingestionSources.enabled })
      .from(ingestionSources)
      .where(eq(ingestionSources.id, sourceId))
      .for('update');
    if (row?.kind !== 'gdrive') return false;
    await tx
      .update(ingestionSources)
      .set({
        secret: updateSourceSecret(secrets, sourceId, null, {
          action: 'replace',
          value: refreshToken,
        }),
        needsAttention: false,
        updatedAt: new Date(),
      })
      .where(eq(ingestionSources.id, sourceId));
    await cancelPolls(tx, sourceId);
    if (row.enabled) await queuePollNow(tx, sourceId);
    await requeueRefusedDocuments(tx, sourceId);
    return true;
  });

/**
 * Ends a consent: exchanges the code for a refresh token and seals it in the source, which
 * then runs at once if enabled. A `state` this session did not start, or one older than ten
 * minutes, binds nothing. The person may untick the read access on the consent page: a grant
 * without it is refused, and revoked unless another Drive source holds a token.
 */
export const completeGoogleConsent = async (
  { db, secrets, connectors, google }: SourcesContext,
  answer: GoogleConsentAnswer,
  sessionId: string,
): Promise<GoogleConsentResult> => {
  const request =
    answer.state === undefined ? undefined : openConsentState(secrets, answer.state, sessionId);
  if (request === undefined) return { outcome: 'invalid' };
  const { sourceId } = request;
  if (answer.error !== undefined || answer.code === undefined) {
    return { outcome: 'denied', source_id: sourceId };
  }
  const client = await google.client();
  if (client === undefined) return { outcome: 'refused', source_id: sourceId };
  const signal = AbortSignal.timeout(EXCHANGE_TIMEOUT_MS);
  const grant = await google.oauth
    .exchange(
      client,
      { code: answer.code, codeVerifier: request.verifier, redirectUri: google.redirectUri },
      signal,
    )
    .catch((error: unknown) => {
      if (error instanceof GoogleAuthorizationError) return undefined;
      throw error;
    });
  if (grant === undefined) return { outcome: 'refused', source_id: sourceId };
  if (!grant.scopes.includes(DRIVE_READONLY_SCOPE)) {
    await forgetDriveToken(db, connectors, grant.refreshToken);
    return { outcome: 'missing_scope', source_id: sourceId };
  }
  if (!(await sealGrant({ db, secrets }, sourceId, grant.refreshToken))) {
    await forgetDriveToken(db, connectors, grant.refreshToken);
    return { outcome: 'invalid' };
  }
  return { outcome: 'connected', source_id: sourceId };
};
