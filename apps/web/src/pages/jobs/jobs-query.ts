import { LISTED_JOB_STATUSES, type ListedJobStatus } from '@liasse/contract/domain';
import type { JobView } from '@liasse/sdk';
import { POLL_MILLISECONDS } from '../../lib/processing.ts';

export const JOBS_QUERY_KEY = ['jobs'] as const;

/** A status of the listing, or every listed one. */
export type JobFilter = ListedJobStatus | 'all';

export const JOB_FILTERS: readonly JobFilter[] = ['all', ...LISTED_JOB_STATUSES];

export const isJobFilter = (value: string): value is JobFilter =>
  JOB_FILTERS.some((filter) => filter === value);

/** How often to read the jobs again: while one of them is queued or running. */
export const pollJobs = (jobs: readonly Pick<JobView, 'status'>[] | undefined): number | false =>
  jobs?.some(({ status }) => status !== 'failed') === true ? POLL_MILLISECONDS : false;
