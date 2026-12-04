import type { JobStatus } from '@liasse/contract/domain';
import { and, desc, eq } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { jobs, listedJobIn } from '../db/schema/jobs.ts';
import type { JobTransaction } from './kinds.ts';

const JOB_COLUMNS = {
  id: jobs.id,
  kind: jobs.kind,
  payload: jobs.payload,
  status: jobs.status,
  attempts: jobs.attempts,
  maxAttempts: jobs.maxAttempts,
  runAfter: jobs.runAfter,
  lastError: jobs.lastError,
  createdAt: jobs.createdAt,
} as const;

export interface JobRow {
  readonly id: string;
  readonly kind: string;
  /** As stored: it may not match the schema of the kind. */
  readonly payload: unknown;
  readonly status: JobStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly runAfter: Date;
  readonly lastError: string | null;
  readonly createdAt: Date;
}

export interface JobRowFilter {
  /** At least one. */
  readonly statuses: readonly JobStatus[];
  readonly kind?: string | undefined;
  readonly limit: number;
}

/** The jobs in one of `statuses`, the one created last first. */
export const listJobRows = async (
  db: Database,
  { statuses, kind, limit }: JobRowFilter,
): Promise<readonly JobRow[]> =>
  db
    .select(JOB_COLUMNS)
    .from(jobs)
    .where(and(listedJobIn(statuses), kind === undefined ? undefined : eq(jobs.kind, kind)))
    .orderBy(desc(jobs.createdAt), desc(jobs.id))
    .limit(limit);

export const readJobRow = async (
  db: Database | JobTransaction,
  id: string,
): Promise<JobRow | undefined> => {
  const [row] = await db.select(JOB_COLUMNS).from(jobs).where(eq(jobs.id, id));
  return row;
};

/**
 * Locks the job until the transaction ends, while it is in `status`: undefined otherwise.
 * A worker claims a queued job with `SKIP LOCKED`, so it passes over one held here.
 */
export const lockJobRow = async (
  tx: JobTransaction,
  id: string,
  status: JobStatus,
): Promise<JobRow | undefined> => {
  const [row] = await tx
    .select(JOB_COLUMNS)
    .from(jobs)
    .where(and(eq(jobs.id, id), eq(jobs.status, status)))
    .for('update');
  return row;
};

/** Removes the job while it is in `status`. Resolves to whether it removed it. */
export const deleteJobRow = async (
  db: Database | JobTransaction,
  id: string,
  status: JobStatus,
): Promise<boolean> => {
  const deleted = await db
    .delete(jobs)
    .where(and(eq(jobs.id, id), eq(jobs.status, status)))
    .returning({ id: jobs.id });
  return deleted.length > 0;
};
