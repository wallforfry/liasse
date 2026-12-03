import { isDeepStrictEqual } from 'node:util';
import type { SourceRun } from '@liasse/contract';
import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import type { JsonObject } from '../db/columns.ts';
import { ingestionSources } from '../db/schema/sources.ts';
import { withSessionAdvisoryLock } from '../db/session-lock.ts';
import type { SecretBox } from '../settings/secret-box.ts';
import { SourceCredentialsError, type SourceConnectors } from './connector.ts';
import { requireConfiguredAs, SourceReconfiguredError } from './reconfigured.ts';
import {
  countOutcome,
  EMPTY_TALLY,
  type ItemOutcome,
  type RunTally,
  summaryMessage,
  summaryOf,
} from './run-summary.ts';
import { takeChange, type TakeChangeDeps } from './take-change.ts';
import { cancelPolls, scheduleNextPoll } from './schedule.ts';
import { connectSource } from './connect.ts';
import { readSource, type StoredSource } from './store.ts';

export interface SourcePollDeps extends TakeChangeDeps {
  readonly secrets: SecretBox;
  readonly connectors: SourceConnectors;
}

const lockKey = (sourceId: string) => sql`hashtextextended(${`liasse.source-run:${sourceId}`}, 0)`;

const MINUTE_MS = 60_000;

// Stored only while the source has the configuration the cursor was read with: a run that
// read the former one must not overwrite where the saved one starts.
const saveCursor = (db: Database, source: StoredSource, cursor: JsonObject): Promise<void> =>
  db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(ingestionSources)
      .where(eq(ingestionSources.id, source.id))
      .for('no key update');
    if (row === undefined) return;
    requireConfiguredAs(row, source.config);
    await tx.update(ingestionSources).set({ cursor }).where(eq(ingestionSources.id, source.id));
  });

// Every change is handled in order and its cursor stored before the next one is asked for:
// a run that stops re-reads at most the item it was on, which the hash dedup absorbs.
// Resolves to whether a save changed the configuration meanwhile, which stopped the read.
const readChanges = async (
  deps: SourcePollDeps,
  source: StoredSource,
  signal: AbortSignal,
  onOutcome: (outcome: ItemOutcome) => void,
): Promise<boolean> => {
  const session = await connectSource(deps.secrets, deps.connectors, source, signal);
  try {
    for await (const change of session.changes(source.cursor)) {
      for (const outcome of await takeChange(deps, source, change)) onOutcome(outcome);
      await saveCursor(deps.db, source, change.cursor);
    }
    return false;
  } catch (error) {
    if (error instanceof SourceReconfiguredError) return true;
    throw error;
  } finally {
    // The run's own outcome matters, not whether the server saw the logout.
    await session.close().catch(() => undefined);
  }
};

const isRunnable = (source: StoredSource | undefined): source is StoredSource =>
  source !== undefined && source.enabled && !source.needsAttention;

// The run a save queues finds the lock of this one held and ends: this run reads again with
// the configuration saved, until it read with the one stored. Resolves to the source as
// last read, or undefined once it no longer runs.
const readUntilSettled = async (
  deps: SourcePollDeps,
  first: StoredSource,
  signal: AbortSignal,
  onOutcome: (outcome: ItemOutcome) => void,
  onReread: (source: StoredSource) => void,
): Promise<StoredSource | undefined> => {
  let source = first;
  for (;;) {
    const reconfigured = await readChanges(deps, source, signal, onOutcome);
    const saved = await readSource(deps.db, source.id);
    if (!isRunnable(saved)) return undefined;
    if (!reconfigured && isDeepStrictEqual(saved.config, source.config)) return saved;
    source = saved;
    onReread(saved);
  }
};

const nextRunAfter = (source: StoredSource, from: Date): Date =>
  new Date(from.getTime() + source.pollIntervalMinutes * MINUTE_MS);

const finishRun = async (db: Database, sourceId: string, run: SourceRun): Promise<void> => {
  await db.update(ingestionSources).set({ lastRun: run }).where(eq(ingestionSources.id, sourceId));
};

// Polling stops until a person saves the source, unless one did since the run read it.
const flagCredentials = (db: Database, source: StoredSource, run: SourceRun): Promise<void> =>
  db.transaction(async (tx) => {
    const flagged = await tx
      .update(ingestionSources)
      .set({ lastRun: run, needsAttention: true })
      .where(
        and(
          eq(ingestionSources.id, source.id),
          // The Date read back has milliseconds only, the column microseconds.
          sql`date_trunc('milliseconds', ${ingestionSources.updatedAt}) = ${source.updatedAt.toISOString()}::timestamptz`,
        ),
      )
      .returning({ id: ingestionSources.id });
    if (flagged.length === 0) return;
    await cancelPolls(tx, source.id);
  });

const errorMessage = (error: unknown): string =>
  summaryMessage(error instanceof Error ? error.message : String(error));

const runLocked = async (
  deps: SourcePollDeps,
  sourceId: string,
  signal: AbortSignal,
): Promise<void> => {
  const first = await readSource(deps.db, sourceId);
  if (!isRunnable(first)) return;
  const startedAt = new Date();
  await scheduleNextPoll(deps.db, sourceId, nextRunAfter(first, startedAt));
  let tally: RunTally = EMPTY_TALLY;
  let source = first;
  try {
    const settled = await readUntilSettled(
      deps,
      first,
      signal,
      (outcome) => {
        tally = countOutcome(tally, outcome);
      },
      (saved) => {
        source = saved;
      },
    );
    await finishRun(deps.db, sourceId, summaryOf(startedAt, tally, null));
    // A save removes the run queued at the start, and the run it queues finds the lock held.
    if (settled !== undefined) {
      await scheduleNextPoll(deps.db, sourceId, nextRunAfter(settled, new Date()));
    }
  } catch (error) {
    if (error instanceof SourceCredentialsError) {
      const run = summaryOf(startedAt, tally, {
        kind: 'credentials',
        message: errorMessage(error),
      });
      await flagCredentials(deps.db, source, run);
      return;
    }
    const run = summaryOf(startedAt, tally, { kind: 'transient', message: errorMessage(error) });
    await finishRun(deps.db, sourceId, run);
    throw error;
  }
};

/**
 * Reads what a source holds since its cursor and ingests it, unless another run of the
 * same source is in progress, in which case it returns at once. A save that changes the
 * configuration during a run stops what it reads with the former one, recording nothing of
 * the item it was on, and the run reads again with the saved one. A transient failure is
 * recorded and rethrown, for the retries of the queue; a refusal of the credentials
 * stops the polling of the source until a person saves it, or for a Drive source, until a
 * new consent at Google.
 */
export const pollSource = async (
  deps: SourcePollDeps,
  sourceId: string,
  signal: AbortSignal,
): Promise<void> => {
  await withSessionAdvisoryLock(deps.db, lockKey(sourceId), () =>
    runLocked(deps, sourceId, signal),
  );
};
