import { z } from 'zod';
import { LISTED_JOB_STATUSES } from './domain/enums.ts';
import { MAX_LISTED_JOBS } from './domain/limits.ts';

const listedJobStatusSchema = z.enum(LISTED_JOB_STATUSES);

// The name a kind of job is defined with: lower case words joined by underscores.
const jobKindSchema = z.string().regex(/^[a-z][a-z_]{0,63}$/, 'not a job kind');

export const jobViewSchema = z.strictObject({
  id: z.string(),
  kind: jobKindSchema.describe('What the job does, such as `process_document` or `source_poll`.'),
  status: listedJobStatusSchema,
  attempts: z.int().min(0).describe('Attempts started so far, a running one included.'),
  max_attempts: z.int().min(1),
  run_after: z.iso
    .datetime()
    .describe('When a queued job is due: its first run, its retry or its deferral.'),
  created_at: z.iso.datetime(),
  last_error: z
    .string()
    .nullable()
    .describe('The error of its latest failed attempt, secrets redacted.'),
  document_id: z.string().nullable().describe('The document the job works on, if any.'),
  source_id: z.string().nullable().describe('The ingestion source the job runs, if any.'),
  cancellable: z
    .boolean()
    .describe(
      'Whether `POST /jobs/:id/cancel` accepts it: a queued job, except a run of a source ' +
        'and the nightly consolidation, which keep a schedule.',
    ),
  cancel_fails_document: z
    .boolean()
    .describe(
      'Whether cancelling it marks its document failed, with the error ' +
        '`processing_cancelled`: the processing of a document, unless another one is pending.',
    ),
  retryable: z
    .boolean()
    .describe(
      'Whether `POST /jobs/:id/retry` may accept it: a failed job of a known kind. The retry ' +
        'is still refused when what the job worked on changed since.',
    ),
});
export type JobView = z.output<typeof jobViewSchema>;

export const listJobsOptionsSchema = z.strictObject({
  status: listedJobStatusSchema
    .optional()
    .describe('Only the jobs in this status. Default: queued, running and failed.'),
  kind: jobKindSchema.optional().describe('Only the jobs of this kind.'),
});
export type ListJobsOptions = z.output<typeof listJobsOptionsSchema>;
export type ListJobsRequest = z.input<typeof listJobsOptionsSchema>;

export const jobListSchema = z.strictObject({
  jobs: z
    .array(jobViewSchema)
    .max(MAX_LISTED_JOBS)
    .describe(
      `The jobs, the one created last first, at most ${String(MAX_LISTED_JOBS)}. A job that ` +
        'succeeded is never listed.',
    ),
  truncated: z.boolean().describe('More jobs match than were listed.'),
});
export type JobList = z.output<typeof jobListSchema>;

export const jobRetrySchema = z.strictObject({
  queued: z
    .boolean()
    .describe(
      'Whether a new job was queued. False when one that does the same work was already ' +
        'waiting. The failed job is removed either way.',
    ),
});
export type JobRetry = z.output<typeof jobRetrySchema>;
