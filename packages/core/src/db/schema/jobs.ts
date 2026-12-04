import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import {
  JOB_STATUSES,
  type JobStatus,
  LISTED_JOB_STATUSES,
  UNFINISHED_JOB_STATUSES,
} from '@liasse/contract/domain';
import { index, integer, pgTable, text } from 'drizzle-orm/pg-core';
import { ID_PREFIXES, newId } from '../../domain/ids.ts';
import { createdAt, instant, jsonObject } from '../columns.ts';
import { jobStatus } from './enums.ts';

// Written into the SQL as literals, never bound: Postgres uses a partial index only for a
// condition it can prove implies the one of the index, which a bound parameter does not.
// Only the values of the enumeration are written, whatever the caller passes.
const statusList = (statuses: readonly JobStatus[]): SQL =>
  sql.raw(
    `(${JOB_STATUSES.filter((status) => statuses.includes(status))
      .map((status) => `'${status}'`)
      .join(', ')})`,
  );

const UNFINISHED_STATUSES = statusList(UNFINISHED_JOB_STATUSES);
const LISTED_STATUSES = statusList(LISTED_JOB_STATUSES);

export const jobs = pgTable(
  'jobs',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => newId(ID_PREFIXES.job)),
    kind: text('kind').notNull(),
    payload: jsonObject('payload'),
    status: jobStatus('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    runAfter: instant('run_after').notNull().defaultNow(),
    lockedAt: instant('locked_at'),
    lastError: text('last_error'),
    // The version of the stored settings when the job was queued: a worker whose settings
    // are older puts the newer ones in force before it runs the job.
    settingsVersion: integer('settings_version').notNull().default(0),
    createdAt: createdAt(),
  },
  (table) => [
    index('jobs_dequeue_idx')
      .on(table.runAfter)
      .where(sql`${table.status} = 'queued'`),
    index('jobs_unfinished_document_idx')
      .on(sql`(${table.payload}->>'documentId')`)
      .where(sql`${table.status} in ${UNFINISHED_STATUSES}`),
    // The listing of the operator: the succeeded jobs, which stay, are never read there.
    index('jobs_listed_idx')
      .on(table.createdAt.desc().nullsFirst(), table.id.desc().nullsFirst())
      .where(sql`${table.status} in ${LISTED_STATUSES}`),
  ],
);

/**
 * A job not finished yet whose payload names the document, through
 * `jobs_unfinished_document_idx`.
 */
export const unfinishedJobOfDocument = (documentId: SQLWrapper | string): SQL =>
  sql`${jobs.status} in ${UNFINISHED_STATUSES} and ${jobs.payload}->>'documentId' = ${documentId}`;

/** A job in one of `statuses`, at least one, through `jobs_listed_idx` for listed ones. */
export const listedJobIn = (statuses: readonly JobStatus[]): SQL =>
  sql`${jobs.status} in ${statusList(statuses)}`;
