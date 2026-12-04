import { jobListSchema, jobRetrySchema, listJobsOptionsSchema } from '@liasse/contract';
import { cancelJob, dismissJob, listJobs, retryJob } from '@liasse/core/api';
import { Hono } from 'hono';
import { z } from 'zod';
import { failures, jsonResponse, operation, valid } from '../describe.ts';
import type { AppEnv, AppRoutes } from '../env.ts';
import { idParam } from '../query-params.ts';
import type { RouteDeps } from './deps.ts';

const TAG = 'Jobs';

const text = z.string().optional();

const listQuery = z.strictObject({ status: text, kind: text }).pipe(listJobsOptionsSchema);

export const jobRoutes = ({ authenticated }: RouteDeps): AppRoutes =>
  new Hono<AppEnv>()
    .get(
      '/jobs',
      operation({
        summary: 'List the jobs queued, running or failed, the newest first',
        tag: TAG,
        responses: {
          200: jsonResponse('The jobs, at most a page of them.', jobListSchema),
          ...failures(400),
        },
      }),
      authenticated,
      valid('query', listQuery),
      async (context) => context.json(await listJobs(context.var.api, context.req.valid('query'))),
    )
    .post(
      '/jobs/:id/cancel',
      operation({
        summary: 'Cancel a queued job; a cancelled processing fails its document',
        tag: TAG,
        responses: { 204: { description: 'Cancelled.' }, ...failures(400, 404) },
      }),
      authenticated,
      valid('param', idParam),
      async (context) => {
        await cancelJob(context.var.api, context.req.valid('param').id);
        return context.body(null, 204);
      },
    )
    .post(
      '/jobs/:id/retry',
      operation({
        summary: 'Queue the work of a failed job again, and remove the failed job',
        tag: TAG,
        responses: {
          202: jsonResponse('Whether a new job was queued.', jobRetrySchema),
          ...failures(400, 404),
        },
      }),
      authenticated,
      valid('param', idParam),
      async (context) =>
        context.json(await retryJob(context.var.api, context.req.valid('param').id), 202),
    )
    .delete(
      '/jobs/:id',
      operation({
        summary: 'Dismiss a failed job without retrying it',
        tag: TAG,
        responses: { 204: { description: 'Dismissed.' }, ...failures(400, 404) },
      }),
      authenticated,
      valid('param', idParam),
      async (context) => {
        await dismissJob(context.var.api, context.req.valid('param').id);
        return context.body(null, 204);
      },
    );
