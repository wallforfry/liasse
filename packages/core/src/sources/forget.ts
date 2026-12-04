import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { Transaction } from '../db/isolation.ts';
import { ingestionSources } from '../db/schema/sources.ts';
import type { SourceConnectors } from './connector.ts';

const FORGET_TIMEOUT_MS = 30_000;

const DRIVE_GRANT_LOCK = sql`SELECT pg_advisory_xact_lock(hashtextextended('liasse.gdrive-grant', 0))`;

/**
 * Takes, for the rest of `tx`, the lock of the Google grant of the Drive sources, which
 * every transaction that seals a Drive token or decides on its revocation holds. Taken
 * first, before any row, so that its holders all lock in one order.
 */
export const lockDriveGrant = async (tx: Transaction): Promise<void> => {
  await tx.execute(DRIVE_GRANT_LOCK);
};

/**
 * Revokes a Drive token unless another Drive source still holds one, in `tx`, which holds
 * `lockDriveGrant`: no consent seals a token between the count and the revocation. Google
 * documents a revocation as ending the grant of the client for the account, every token
 * of it included, and Liasse does not know which account a source connected: a token is
 * left to end on its own (six months unused) rather than cut the authorization of another
 * source. Best effort: a refusal or an outage of Google changes nothing in Liasse.
 */
export const forgetDriveToken = async (
  tx: Transaction,
  connectors: SourceConnectors,
  token: string,
): Promise<void> => {
  const { forget } = connectors.gdrive;
  if (forget === undefined) return;
  const holders = await tx.$count(
    ingestionSources,
    and(eq(ingestionSources.kind, 'gdrive'), isNotNull(ingestionSources.secret)),
  );
  if (holders > 0) return;
  await forget(token, AbortSignal.timeout(FORGET_TIMEOUT_MS)).catch(() => undefined);
};
